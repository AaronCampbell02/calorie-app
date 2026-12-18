"""Small passcode-protected REST API for manual calorie tracking."""

import json
import logging
import os
from datetime import date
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
from .dates import local_datetime_on_day, local_day_window
from .models import (
    MealInput,
    MealAnalysisResult,
    ProfileInput,
    SavedMealInput,
    SavedMealLogInput,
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


def _number(value: Decimal | int | float | None) -> float:
    return float(value or 0)


def _jsonb(value: Any) -> Jsonb | None:
    return Jsonb(value) if value is not None else None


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
        profile = connection.execute(
            "SELECT current_calorie_goal FROM profile WHERE id = 1"
        ).fetchone()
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
        "current_calorie_goal": profile["current_calorie_goal"] if profile else None,
        "latest_weigh_in": latest_weigh_in,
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
    if image_bytes is None and not caption:
        raise HTTPException(status_code=400, detail="Add a photo or describe what you ate or drank")
    try:
        return await run_in_threadpool(
            analyze_photo, image_bytes, mime_type, caption or None, previous, answers
        )
    except HTTPException:
        raise
    except Exception as exc:
        model = os.getenv("GEMINI_MODEL", "gemini-3.8-flash")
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
        return connection.execute(
            f"""INSERT INTO weigh_ins (weight_kg, measured_at)
                VALUES (%s, COALESCE(%s, CURRENT_TIMESTAMP))
                RETURNING {WEIGH_IN_COLUMNS}""",
            (weigh_in.weight_kg, weigh_in.measured_at),
        ).fetchone()


@protected.put("/api/weigh-ins/{weigh_in_id}")
def update_weigh_in(weigh_in_id: int, weigh_in: WeighInInput) -> dict[str, Any]:
    with get_connection() as connection:
        updated = connection.execute(
            f"""UPDATE weigh_ins SET weight_kg = %s,
                measured_at = COALESCE(%s, measured_at)
                WHERE id = %s RETURNING {WEIGH_IN_COLUMNS}""",
            (weigh_in.weight_kg, weigh_in.measured_at, weigh_in_id),
        ).fetchone()
    if updated is None:
        raise HTTPException(status_code=404, detail="Weigh-in not found")
    return updated


@protected.get("/api/profile")
def get_profile() -> dict[str, int | float | None]:
    with get_connection() as connection:
        profile = connection.execute(
            """SELECT current_calorie_goal, target_weight_kg, weekly_rate_kg
                FROM profile WHERE id = 1"""
        ).fetchone()
    return profile or {
        "current_calorie_goal": None,
        "target_weight_kg": None,
        "weekly_rate_kg": None,
    }


@protected.put("/api/profile")
def update_profile(profile: ProfileInput) -> dict[str, int | float | None]:
    with get_connection() as connection:
        return connection.execute(
            """INSERT INTO profile
                    (id, current_calorie_goal, target_weight_kg, weekly_rate_kg)
                VALUES (1, %s, %s, %s)
                ON CONFLICT (id) DO UPDATE SET
                    current_calorie_goal = EXCLUDED.current_calorie_goal,
                    target_weight_kg = EXCLUDED.target_weight_kg,
                    weekly_rate_kg = EXCLUDED.weekly_rate_kg,
                    updated_at = CURRENT_TIMESTAMP
                RETURNING current_calorie_goal, target_weight_kg, weekly_rate_kg""",
            (
                profile.current_calorie_goal,
                profile.target_weight_kg,
                profile.weekly_rate_kg,
            ),
        ).fetchone()


app.include_router(protected)
