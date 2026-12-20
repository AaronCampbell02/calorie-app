"""Small passcode-protected REST API for manual calorie tracking."""

import json
import logging
import os
from datetime import date, timedelta
from decimal import Decimal
from email import policy
from email.parser import BytesParser
from typing import Any

from fastapi import (
    APIRouter,
    Body,
    Depends,
    FastAPI,
    HTTPException,
    Query,
    Request,
    Response,
    status,
)
from psycopg.types.json import Jsonb
from starlette.concurrency import run_in_threadpool

from .auth import require_passcode
from .database import get_connection
from .analysis import (
    adaptive_tdee_estimate,
    build_weight_trend,
    calculate_daily_target,
    formula_tdee,
)
from .dates import local_date_for_datetime, local_datetime_on_day, local_day_window
from .models import (
    MealInput,
    MealAnalysisResult,
    ProfileInput,
    SavedMealInput,
    SavedMealLogInput,
    WeightLogInput,
    WeighInInput,
)
from .gemini import analyze_photo

logger = logging.getLogger(__name__)
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
protected = APIRouter(dependencies=[Depends(require_passcode)])

MEAL_COLUMNS = (
    "id, name, calories, protein_g, carbohydrates_g, fat_g, fibre_g, "
    "items_json, health_score, health_note, eaten_at"
)
WEIGH_IN_COLUMNS = "id, weight_kg, measured_at"
SAVED_MEAL_COLUMNS = (
    "id, name, calories, protein_g, carbs_g, fat_g, fibre_g, items_json, "
    "health_score, health_note, created_at"
)
USER_PROFILE_FIELDS = (
    "sex",
    "age",
    "height_cm",
    "activity_level",
    "goal",
    "target_rate_kg_per_week",
    "manual_calorie_target",
)


def _number(value: Decimal | int | float | None) -> float:
    return float(value or 0)


def _jsonb(value: Any) -> Jsonb | None:
    return Jsonb(value) if value is not None else None


def _upsert_weight_log(connection: Any, day: date, weight_kg: float) -> dict[str, Any]:
    return connection.execute(
        """INSERT INTO weight_logs (date, weight_kg)
            VALUES (%s, %s)
            ON CONFLICT (date) DO UPDATE SET
                weight_kg = EXCLUDED.weight_kg,
                updated_at = CURRENT_TIMESTAMP
            RETURNING date, weight_kg""",
        (day, weight_kg),
    ).fetchone()


def _sync_legacy_weigh_in(connection: Any, day: date, weight_kg: float) -> None:
    _, start, end = local_day_window(day)
    existing = connection.execute(
        """SELECT id FROM weigh_ins WHERE measured_at >= %s AND measured_at < %s
            ORDER BY measured_at DESC, id DESC LIMIT 1""",
        (start, end),
    ).fetchone()
    if existing:
        connection.execute(
            "UPDATE weigh_ins SET weight_kg = %s WHERE id = %s",
            (weight_kg, existing["id"]),
        )
    else:
        connection.execute(
            "INSERT INTO weigh_ins (weight_kg, measured_at) VALUES (%s, %s)",
            (weight_kg, start),
        )


def _maintenance_and_target(connection: Any) -> dict[str, Any]:
    """Use one fixed 30-day calibration window for every app surface."""
    today, _, end = local_day_window()
    start_day = today - timedelta(days=29)
    _, start, _ = local_day_window(start_day)
    meal_rows = connection.execute(
        "SELECT eaten_at, calories FROM meals WHERE eaten_at >= %s AND eaten_at < %s",
        (start, end),
    ).fetchall()
    weight_rows = connection.execute(
        "SELECT date, weight_kg FROM weight_logs WHERE date <= %s ORDER BY date",
        (today,),
    ).fetchall()
    profile = connection.execute(
        """SELECT sex, age, height_cm, activity_level, goal,
                target_rate_kg_per_week, manual_calorie_target
            FROM user_profile WHERE id = 1"""
    ).fetchone() or {}

    daily_calories: dict[date, int] = {}
    for meal in meal_rows:
        meal_day = local_date_for_datetime(meal["eaten_at"])
        daily_calories[meal_day] = daily_calories.get(meal_day, 0) + meal["calories"]
    logged_days = len(daily_calories)
    average_calories = (
        sum(daily_calories.values()) / logged_days if logged_days else None
    )
    weights = [
        {"date": row["date"], "weight_kg": _number(row["weight_kg"])}
        for row in weight_rows
        if row["date"] >= start_day
    ]
    weight_span = (weights[-1]["date"] - weights[0]["date"]).days if len(weights) >= 2 else 0
    trend = build_weight_trend(start_day, today, weights)
    trend_by_day = {point["date"]: point["trend_kg"] for point in trend}
    adaptive = adaptive_tdee_estimate(
        average_calories,
        logged_days,
        weight_span,
        trend_by_day.get(weights[0]["date"]) if weights else None,
        trend_by_day.get(weights[-1]["date"]) if weights else None,
    )
    latest_weight = weight_rows[-1] if weight_rows else None
    formula = formula_tdee(
        profile.get("sex"),
        profile.get("age"),
        _number(profile.get("height_cm")) or None,
        profile.get("activity_level"),
        _number(latest_weight["weight_kg"]) if latest_weight else None,
    )
    maintenance = adaptive if adaptive is not None else formula
    source = "adaptive" if adaptive is not None else "formula"

    daily_target = calculate_daily_target(
        maintenance,
        profile.get("manual_calorie_target"),
        profile.get("goal"),
        profile.get("target_rate_kg_per_week"),
    )

    return {
        "maintenance_kcal": maintenance,
        "daily_target_kcal": daily_target,
        "maintenance_source": source,
    }


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@protected.get("/api/today")
def get_today(day: date | None = Query(default=None, alias="date")) -> dict[str, Any]:
    today, start, end = local_day_window(day)
    with get_connection() as connection:
        meals = connection.execute(
            f"""SELECT {MEAL_COLUMNS} FROM meals
                WHERE eaten_at >= %s AND eaten_at < %s
                ORDER BY eaten_at DESC, id DESC""",
            (start, end),
        ).fetchall()
        targets = _maintenance_and_target(connection)
        latest_weigh_in = connection.execute(
            f"""SELECT {WEIGH_IN_COLUMNS} FROM weigh_ins
                ORDER BY measured_at DESC, id DESC LIMIT 1"""
        ).fetchone()

    totals = {
        "calories": sum(meal["calories"] for meal in meals),
        "protein_g": _number(sum((meal["protein_g"] for meal in meals), Decimal(0))),
        "carbohydrates_g": _number(
            sum((meal["carbohydrates_g"] for meal in meals), Decimal(0))
        ),
        "fat_g": _number(sum((meal["fat_g"] for meal in meals), Decimal(0))),
        "fibre_g": _number(sum((meal["fibre_g"] for meal in meals), Decimal(0))),
    }
    scored_meals = [meal["health_score"] for meal in meals if meal["health_score"] is not None]
    return {
        "date": today,
        "meals": meals,
        "totals": totals,
        "daily_health_score": round(sum(scored_meals) / len(scored_meals), 1) if scored_meals else None,
        "current_calorie_goal": targets["daily_target_kcal"],
        **targets,
        "latest_weigh_in": latest_weigh_in,
    }


@protected.get("/api/weights")
def list_weight_logs(
    day_range: str = Query(default="30d", alias="range", pattern="^(7d|30d|90d|1y)$"),
) -> list[dict[str, Any]]:
    days = {"7d": 7, "30d": 30, "90d": 90, "1y": 365}[day_range]
    today, _, _ = local_day_window()
    start = today - timedelta(days=days - 1)
    with get_connection() as connection:
        return connection.execute(
            'SELECT date, weight_kg FROM weight_logs WHERE date >= %s AND date <= %s ORDER BY date',
            (start, today),
        ).fetchall()


@protected.post("/api/weights", status_code=status.HTTP_201_CREATED)
def create_weight_log(weight: WeightLogInput) -> dict[str, Any]:
    with get_connection() as connection:
        logged = _upsert_weight_log(connection, weight.date, weight.weight_kg)
        _sync_legacy_weigh_in(connection, weight.date, weight.weight_kg)
    return logged


@protected.delete("/api/weights/{weight_date}", status_code=status.HTTP_204_NO_CONTENT)
def delete_weight_log(weight_date: date) -> Response:
    _, start, end = local_day_window(weight_date)
    with get_connection() as connection:
        deleted = connection.execute(
            "DELETE FROM weight_logs WHERE date = %s RETURNING date", (weight_date,)
        ).fetchone()
        connection.execute(
            "DELETE FROM weigh_ins WHERE measured_at >= %s AND measured_at < %s",
            (start, end),
        )
    if deleted is None:
        raise HTTPException(status_code=404, detail="Weight entry not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@protected.get("/api/analysis")
def get_analysis(
    day_range: str = Query(default="30d", alias="range", pattern="^(7d|30d|90d|1y)$"),
) -> dict[str, Any]:
    range_days = {"7d": 7, "30d": 30, "90d": 90, "1y": 365}[day_range]
    end_day, _, end = local_day_window()
    start_day = end_day - timedelta(days=range_days - 1)
    _, start, _ = local_day_window(start_day)
    with get_connection() as connection:
        meal_rows = connection.execute(
            """SELECT eaten_at, calories, protein_g, carbohydrates_g, fat_g, fibre_g
                FROM meals WHERE eaten_at >= %s AND eaten_at < %s""",
            (start, end),
        ).fetchall()
        all_weight_rows = connection.execute(
            'SELECT date, weight_kg FROM weight_logs WHERE date <= %s ORDER BY date',
            (end_day,),
        ).fetchall()
        latest_weight = connection.execute(
            'SELECT weight_kg FROM weight_logs ORDER BY date DESC LIMIT 1'
        ).fetchone()
        user_profile = connection.execute(
            """SELECT sex, age, height_cm, activity_level, goal,
                    target_rate_kg_per_week, manual_calorie_target
                FROM user_profile WHERE id = 1"""
        ).fetchone() or {}
        targets = _maintenance_and_target(connection)

    daily_totals: dict[date, dict[str, Any]] = {}
    for meal in meal_rows:
        local_date = local_date_for_datetime(meal["eaten_at"])
        totals = daily_totals.setdefault(
            local_date,
            {"calories": 0, "protein_g": Decimal(0), "carbs_g": Decimal(0), "fat_g": Decimal(0), "fibre_g": Decimal(0)},
        )
        totals["calories"] += meal["calories"]
        totals["protein_g"] += meal["protein_g"]
        totals["carbs_g"] += meal["carbohydrates_g"]
        totals["fat_g"] += meal["fat_g"]
        totals["fibre_g"] += meal["fibre_g"]

    logged_days_count = len(daily_totals)
    avg_calories = (
        sum(day_totals["calories"] for day_totals in daily_totals.values()) / logged_days_count
        if logged_days_count else None
    )
    macro_avgs = {
        key: (
            round(sum((_number(values[key]) for values in daily_totals.values()), 0.0) / logged_days_count, 2)
            if logged_days_count else None
        )
        for key in ("protein_g", "carbs_g", "fat_g", "fibre_g")
    }
    daily_calories = [
        {"date": start_day + timedelta(days=offset), "calories": daily_totals.get(start_day + timedelta(days=offset), {}).get("calories", 0)}
        for offset in range(range_days)
    ]
    all_weights = [
        {"date": row["date"], "weight_kg": _number(row["weight_kg"])}
        for row in all_weight_rows
    ]
    weights = [entry for entry in all_weights if entry["date"] >= start_day]
    trend_start_date = all_weights[0]["date"] if all_weights else start_day
    full_weight_trend = build_weight_trend(trend_start_date, end_day, all_weights)
    weight_trend = [point for point in full_weight_trend if point["date"] >= start_day]
    trend_by_day = {point["date"]: point["trend_kg"] for point in weight_trend}

    weight_span_days = (weights[-1]["date"] - weights[0]["date"]).days if len(weights) >= 2 else 0
    actual_change = None
    trend_start = trend_end = None
    if len(weights) >= 2:
        trend_start = trend_by_day.get(weights[0]["date"])
        trend_end = trend_by_day.get(weights[-1]["date"])
        if trend_start is not None and trend_end is not None:
            actual_change = round(trend_end - trend_start, 3)
    adaptive_tdee = adaptive_tdee_estimate(
        avg_calories,
        logged_days_count,
        weight_span_days,
        trend_start,
        trend_end,
    )

    formula = formula_tdee(
        user_profile.get("sex"),
        user_profile.get("age"),
        _number(user_profile.get("height_cm")) or None,
        user_profile.get("activity_level"),
        _number(latest_weight.get("weight_kg")) if latest_weight else None,
    )
    active_tdee = targets["maintenance_kcal"]
    tdee_source = targets["maintenance_source"]
    avg_surplus_deficit = (
        round(avg_calories - targets["maintenance_kcal"], 1)
        if avg_calories is not None and targets["maintenance_kcal"] is not None else None
    )

    return {
        "range": day_range,
        "logged_days_count": logged_days_count,
        "avg_calories": round(avg_calories, 1) if avg_calories is not None else None,
        "avg_protein_g": macro_avgs["protein_g"],
        "avg_carbs_g": macro_avgs["carbs_g"],
        "avg_fat_g": macro_avgs["fat_g"],
        "avg_fibre_g": macro_avgs["fibre_g"],
        "formula_tdee": formula,
        "adaptive_tdee": adaptive_tdee,
        "active_tdee": active_tdee,
        "tdee_source": tdee_source,
        "calorie_target": targets["daily_target_kcal"],
        **targets,
        "avg_surplus_deficit": avg_surplus_deficit,
        "expected_change_kg_per_week": round(avg_surplus_deficit * 7 / 7700, 3) if avg_surplus_deficit is not None else None,
        "expected_change_kg_per_month": round(avg_surplus_deficit * 30 / 7700, 3) if avg_surplus_deficit is not None else None,
        "daily_calories": daily_calories,
        "weight_trend": weight_trend,
        "actual_change_kg": actual_change,
    }


MAX_MEAL_IMAGE_BYTES = 12 * 1024 * 1024


@protected.post("/api/meals/analyze", response_model=MealAnalysisResult)
async def analyze_meal_photo(
    request: Request,
) -> MealAnalysisResult:
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_MEAL_IMAGE_BYTES + 64 * 1024:
            raise HTTPException(status_code=413, detail="Image is too large; choose a smaller photo")
        body.extend(chunk)
    content_type = request.headers.get("content-type", "")
    message = BytesParser(policy=policy.default).parsebytes(
        f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode() + bytes(body)
    )
    if not message.is_multipart():
        raise HTTPException(status_code=400, detail="Upload the photo as multipart form data")

    fields: dict[str, str] = {}
    image_bytes: bytes | None = None
    mime_type = ""
    for part in message.iter_parts():
        field_name = part.get_param("name", header="content-disposition")
        payload = part.get_payload(decode=True) or b""
        if field_name == "image":
            if image_bytes is not None:
                raise HTTPException(status_code=400, detail="Upload one image at a time")
            image_bytes = payload
            mime_type = part.get_content_type()
        elif field_name:
            fields[field_name] = payload.decode(part.get_content_charset() or "utf-8", errors="replace")

    if image_bytes is not None and mime_type not in {"image/jpeg", "image/png", "image/webp"}:
        raise HTTPException(status_code=415, detail="Choose a JPEG, PNG, or WebP image")
    if image_bytes == b"":
        image_bytes = None
        mime_type = None
    if image_bytes is not None and len(image_bytes) > MAX_MEAL_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Image is too large; choose a smaller photo")

    def parse_form_json(value: str | None, field: str) -> Any:
        if value is None:
            return None
        try:
            return json.loads(value)
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail=f"{field} must contain valid JSON") from exc

    previous = parse_form_json(fields.get("previous_json"), "previous_json")
    answers = parse_form_json(fields.get("answers_json"), "answers_json")
    caption = fields.get("caption", "").strip()
    notes = fields.get("notes", "").strip()
    if len(notes) > 500:
        raise HTTPException(status_code=400, detail="Notes must be 500 characters or fewer")
    if image_bytes is None and not caption:
        raise HTTPException(status_code=400, detail="Add a photo or describe what you ate or drank")
    try:
        return await run_in_threadpool(
            analyze_photo, image_bytes, mime_type, caption or None, previous, answers, notes or None
        )
    except HTTPException:
        raise
    except Exception as exc:
        model = os.getenv("GEMINI_MODEL", "gemini-4-hydrogen")
        logger.exception("Meal analysis request failed (model=%s)", model)
        raise HTTPException(
            status_code=502,
            detail=f"Meal analysis failed ({type(exc).__name__}). Check backend logs.",
        ) from exc


@protected.get("/api/meals")
def list_meals(day: date | None = Query(default=None, alias="date")) -> list[dict[str, Any]]:
    _, start, end = local_day_window(day)
    with get_connection() as connection:
        return connection.execute(
            f"""SELECT {MEAL_COLUMNS} FROM meals
                WHERE eaten_at >= %s AND eaten_at < %s
                ORDER BY eaten_at DESC, id DESC""",
            (start, end),
        ).fetchall()


@protected.post("/api/meals", status_code=status.HTTP_201_CREATED)
def create_meal(
    meal: MealInput,
    day: date | None = Query(default=None, alias="date"),
) -> dict[str, Any]:
    eaten_at = local_datetime_on_day(day, meal.eaten_at) if day else meal.eaten_at
    with get_connection() as connection:
        return connection.execute(
            f"""INSERT INTO meals
                (name, calories, protein_g, carbohydrates_g, fat_g, fibre_g,
                    items_json, health_score, health_note, eaten_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s,
                    COALESCE(%s, CURRENT_TIMESTAMP))
                RETURNING {MEAL_COLUMNS}""",
            (
                meal.name,
                meal.calories,
                meal.protein_g,
                meal.carbohydrates_g,
                meal.fat_g,
                meal.fibre_g,
                _jsonb(meal.items_json),
                meal.health_score,
                meal.health_note,
                eaten_at,
            ),
        ).fetchone()


@protected.put("/api/meals/{meal_id}")
def update_meal(meal_id: int, meal: MealInput) -> dict[str, Any]:
    with get_connection() as connection:
        updated = connection.execute(
            f"""UPDATE meals SET name = %s, calories = %s, protein_g = %s,
                carbohydrates_g = %s, fat_g = %s, fibre_g = %s,
                items_json = %s, health_score = %s, health_note = %s,
                eaten_at = COALESCE(%s, eaten_at)
                WHERE id = %s RETURNING {MEAL_COLUMNS}""",
            (
                meal.name,
                meal.calories,
                meal.protein_g,
                meal.carbohydrates_g,
                meal.fat_g,
                meal.fibre_g,
                _jsonb(meal.items_json),
                meal.health_score,
                meal.health_note,
                meal.eaten_at,
                meal_id,
            ),
        ).fetchone()
    if updated is None:
        raise HTTPException(status_code=404, detail="Meal not found")
    return updated


@protected.delete("/api/meals/{meal_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_meal(meal_id: int) -> Response:
    with get_connection() as connection:
        deleted = connection.execute(
            "DELETE FROM meals WHERE id = %s RETURNING id", (meal_id,)
        ).fetchone()
    if deleted is None:
        raise HTTPException(status_code=404, detail="Meal not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@protected.get("/api/saved-meals")
def list_saved_meals() -> list[dict[str, Any]]:
    with get_connection() as connection:
        return connection.execute(
            f"SELECT {SAVED_MEAL_COLUMNS} FROM saved_meals ORDER BY name, id"
        ).fetchall()


@protected.post("/api/saved-meals", status_code=status.HTTP_201_CREATED)
def create_saved_meal(saved_meal: SavedMealInput) -> dict[str, Any]:
    with get_connection() as connection:
        return connection.execute(
            f"""INSERT INTO saved_meals
                (name, calories, protein_g, carbs_g, fat_g, fibre_g, items_json,
                    health_score, health_note)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING {SAVED_MEAL_COLUMNS}""",
            (
                saved_meal.name,
                saved_meal.calories,
                saved_meal.protein_g,
                saved_meal.carbs_g,
                saved_meal.fat_g,
                saved_meal.fibre_g,
                _jsonb(saved_meal.items_json),
                saved_meal.health_score,
                saved_meal.health_note,
            ),
        ).fetchone()


@protected.put("/api/saved-meals/{saved_meal_id}")
def update_saved_meal(saved_meal_id: int, saved_meal: SavedMealInput) -> dict[str, Any]:
    with get_connection() as connection:
        updated = connection.execute(
            f"""UPDATE saved_meals SET name = %s, calories = %s, protein_g = %s,
                carbs_g = %s, fat_g = %s, fibre_g = %s, items_json = %s,
                health_score = %s, health_note = %s
                WHERE id = %s RETURNING {SAVED_MEAL_COLUMNS}""",
            (
                saved_meal.name,
                saved_meal.calories,
                saved_meal.protein_g,
                saved_meal.carbs_g,
                saved_meal.fat_g,
                saved_meal.fibre_g,
                _jsonb(saved_meal.items_json),
                saved_meal.health_score,
                saved_meal.health_note,
                saved_meal_id,
            ),
        ).fetchone()
    if updated is None:
        raise HTTPException(status_code=404, detail="Saved meal not found")
    return updated


@protected.delete(
    "/api/saved-meals/{saved_meal_id}", status_code=status.HTTP_204_NO_CONTENT
)
def delete_saved_meal(saved_meal_id: int) -> Response:
    with get_connection() as connection:
        deleted = connection.execute(
            "DELETE FROM saved_meals WHERE id = %s RETURNING id", (saved_meal_id,)
        ).fetchone()
    if deleted is None:
        raise HTTPException(status_code=404, detail="Saved meal not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@protected.post("/api/saved-meals/{saved_meal_id}/log", status_code=status.HTTP_201_CREATED)
def log_saved_meal(
    saved_meal_id: int,
    request: SavedMealLogInput = Body(default=SavedMealLogInput()),
    day: date | None = Query(default=None, alias="date"),
) -> dict[str, Any]:
    servings = float(request.servings)
    eaten_at = local_datetime_on_day(day) if day else None
    with get_connection() as connection:
        template = connection.execute(
            f"SELECT {SAVED_MEAL_COLUMNS} FROM saved_meals WHERE id = %s",
            (saved_meal_id,),
        ).fetchone()
        if template is None:
            raise HTTPException(status_code=404, detail="Saved meal not found")
        scaled_items = template["items_json"]
        if isinstance(scaled_items, list):
            scaled_items = [
                {
                    **item,
                    **{
                        key: round(float(item.get(key, 0)) * servings, 2)
                        for key in ("calories", "protein_g", "carbs_g", "fat_g", "fibre_g")
                        if key in item
                    },
                }
                for item in scaled_items
            ]
        logged = connection.execute(
            f"""INSERT INTO meals
                    (name, calories, protein_g, carbohydrates_g, fat_g, fibre_g,
                        items_json, health_score, health_note, eaten_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s,
                    COALESCE(%s, CURRENT_TIMESTAMP))
                RETURNING {MEAL_COLUMNS}""",
            (
                template["name"],
                round(template["calories"] * servings),
                template["protein_g"] * Decimal(str(servings)),
                template["carbs_g"] * Decimal(str(servings)),
                template["fat_g"] * Decimal(str(servings)),
                template["fibre_g"] * Decimal(str(servings)),
                _jsonb(scaled_items),
                template["health_score"],
                template["health_note"],
                eaten_at,
            ),
        ).fetchone()
    if logged is None:
        raise HTTPException(status_code=404, detail="Saved meal not found")
    return logged


@protected.get("/api/weigh-ins")
def list_weigh_ins() -> list[dict[str, Any]]:
    with get_connection() as connection:
        return connection.execute(
            f"SELECT {WEIGH_IN_COLUMNS} FROM weigh_ins ORDER BY measured_at DESC, id DESC"
        ).fetchall()


@protected.post("/api/weigh-ins", status_code=status.HTTP_201_CREATED)
def create_weigh_in(weigh_in: WeighInInput) -> dict[str, Any]:
    with get_connection() as connection:
        created = connection.execute(
            f"""INSERT INTO weigh_ins (weight_kg, measured_at)
                VALUES (%s, COALESCE(%s, CURRENT_TIMESTAMP))
                RETURNING {WEIGH_IN_COLUMNS}""",
            (weigh_in.weight_kg, weigh_in.measured_at),
        ).fetchone()
        _upsert_weight_log(
            connection,
            local_date_for_datetime(created["measured_at"]),
            float(created["weight_kg"]),
        )
    return created


@protected.put("/api/weigh-ins/{weigh_in_id}")
def update_weigh_in(weigh_in_id: int, weigh_in: WeighInInput) -> dict[str, Any]:
    with get_connection() as connection:
        updated = connection.execute(
            f"""UPDATE weigh_ins SET weight_kg = %s,
                measured_at = COALESCE(%s, measured_at)
                WHERE id = %s RETURNING {WEIGH_IN_COLUMNS}""",
            (weigh_in.weight_kg, weigh_in.measured_at, weigh_in_id),
        ).fetchone()
        if updated is not None:
            _upsert_weight_log(
                connection,
                local_date_for_datetime(updated["measured_at"]),
                float(updated["weight_kg"]),
            )
    if updated is None:
        raise HTTPException(status_code=404, detail="Weigh-in not found")
    return updated


@protected.get("/api/profile")
def get_profile() -> dict[str, Any]:
    with get_connection() as connection:
        legacy_profile = connection.execute(
            """SELECT current_calorie_goal, target_weight_kg, weekly_rate_kg
                FROM profile WHERE id = 1"""
        ).fetchone()
        user_profile = connection.execute(
            """SELECT sex, age, height_cm, activity_level, goal,
                    target_rate_kg_per_week, manual_calorie_target
                FROM user_profile WHERE id = 1"""
        ).fetchone()
        targets = _maintenance_and_target(connection)
    return {
        "current_calorie_goal": None,
        "target_weight_kg": None,
        "weekly_rate_kg": None,
        "sex": None,
        "age": None,
        "height_cm": None,
        "activity_level": None,
        "goal": None,
        "target_rate_kg_per_week": None,
        "manual_calorie_target": None,
        **(legacy_profile or {}),
        **(user_profile or {}),
        **targets,
    }


@protected.put("/api/profile")
def update_profile(profile: ProfileInput) -> dict[str, Any]:
    provided_fields = profile.model_fields_set
    user_fields = [field for field in USER_PROFILE_FIELDS if field in provided_fields]
    legacy_fields = [
        field
        for field in ("current_calorie_goal", "target_weight_kg", "weekly_rate_kg")
        if field in provided_fields
    ]
    values = profile.model_dump()
    if "current_calorie_goal" in provided_fields and "manual_calorie_target" not in provided_fields:
        values["manual_calorie_target"] = values["current_calorie_goal"]
        user_fields.append("manual_calorie_target")
    with get_connection() as connection:
        if user_fields:
            assignments = ", ".join(f"{field} = %s" for field in user_fields)
            connection.execute("INSERT INTO user_profile (id) VALUES (1) ON CONFLICT (id) DO NOTHING")
            connection.execute(
                f"UPDATE user_profile SET {assignments}, updated_at = CURRENT_TIMESTAMP WHERE id = 1",
                tuple(values[field] for field in user_fields),
            )
        if legacy_fields:
            assignments = ", ".join(f"{field} = %s" for field in legacy_fields)
            connection.execute("INSERT INTO profile (id) VALUES (1) ON CONFLICT (id) DO NOTHING")
            connection.execute(
                f"UPDATE profile SET {assignments}, updated_at = CURRENT_TIMESTAMP WHERE id = 1",
                tuple(values[field] for field in legacy_fields),
            )
        if "manual_calorie_target" in user_fields:
            connection.execute("INSERT INTO profile (id) VALUES (1) ON CONFLICT (id) DO NOTHING")
            connection.execute(
                "UPDATE profile SET current_calorie_goal = %s, updated_at = CURRENT_TIMESTAMP WHERE id = 1",
                (values["manual_calorie_target"],),
            )
    return get_profile()


app.include_router(protected)
