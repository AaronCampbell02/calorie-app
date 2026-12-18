"""Small passcode-protected REST API for manual calorie tracking."""

from datetime import date
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Body, Depends, FastAPI, HTTPException, Query, Response, status

from .auth import require_passcode
from .database import get_connection
from .dates import local_day_window
from .models import (
    MealInput,
    ProfileInput,
    SavedMealInput,
    SavedMealLogInput,
    WeighInInput,
)

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
protected = APIRouter(dependencies=[Depends(require_passcode)])

MEAL_COLUMNS = "id, name, calories, protein_g, carbohydrates_g, fat_g, eaten_at"
WEIGH_IN_COLUMNS = "id, weight_kg, measured_at"
SAVED_MEAL_COLUMNS = "id, name, calories, protein_g, carbs_g, fat_g, created_at"


def _number(value: Decimal | int | float | None) -> float:
    return float(value or 0)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@protected.get("/api/today")
def get_today() -> dict[str, Any]:
    today, start, end = local_day_window()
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
    }
    return {
        "date": today,
        "meals": meals,
        "totals": totals,
        "current_calorie_goal": profile["current_calorie_goal"] if profile else None,
        "latest_weigh_in": latest_weigh_in,
    }


@protected.get("/api/meals")
def list_meals(day: date | None = Query(default=None, alias="date")) -> list[dict[str, Any]]:
    with get_connection() as connection:
        if day is None:
            return connection.execute(
                f"SELECT {MEAL_COLUMNS} FROM meals ORDER BY eaten_at DESC, id DESC"
            ).fetchall()

        _, start, end = local_day_window(day)
        return connection.execute(
            f"""SELECT {MEAL_COLUMNS} FROM meals
                WHERE eaten_at >= %s AND eaten_at < %s
                ORDER BY eaten_at DESC, id DESC""",
            (start, end),
        ).fetchall()


@protected.post("/api/meals", status_code=status.HTTP_201_CREATED)
def create_meal(meal: MealInput) -> dict[str, Any]:
    with get_connection() as connection:
        return connection.execute(
            f"""INSERT INTO meals
                (name, calories, protein_g, carbohydrates_g, fat_g, eaten_at)
                VALUES (%s, %s, %s, %s, %s, COALESCE(%s, CURRENT_TIMESTAMP))
                RETURNING {MEAL_COLUMNS}""",
            (
                meal.name,
                meal.calories,
                meal.protein_g,
                meal.carbohydrates_g,
                meal.fat_g,
                meal.eaten_at,
            ),
        ).fetchone()


@protected.put("/api/meals/{meal_id}")
def update_meal(meal_id: int, meal: MealInput) -> dict[str, Any]:
    with get_connection() as connection:
        updated = connection.execute(
            f"""UPDATE meals SET name = %s, calories = %s, protein_g = %s,
                carbohydrates_g = %s, fat_g = %s, eaten_at = COALESCE(%s, eaten_at)
                WHERE id = %s RETURNING {MEAL_COLUMNS}""",
            (
                meal.name,
                meal.calories,
                meal.protein_g,
                meal.carbohydrates_g,
                meal.fat_g,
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
                (name, calories, protein_g, carbs_g, fat_g)
                VALUES (%s, %s, %s, %s, %s)
                RETURNING {SAVED_MEAL_COLUMNS}""",
            (
                saved_meal.name,
                saved_meal.calories,
                saved_meal.protein_g,
                saved_meal.carbs_g,
                saved_meal.fat_g,
            ),
        ).fetchone()


@protected.put("/api/saved-meals/{saved_meal_id}")
def update_saved_meal(saved_meal_id: int, saved_meal: SavedMealInput) -> dict[str, Any]:
    with get_connection() as connection:
        updated = connection.execute(
            f"""UPDATE saved_meals SET name = %s, calories = %s, protein_g = %s,
                carbs_g = %s, fat_g = %s
                WHERE id = %s RETURNING {SAVED_MEAL_COLUMNS}""",
            (
                saved_meal.name,
                saved_meal.calories,
                saved_meal.protein_g,
                saved_meal.carbs_g,
                saved_meal.fat_g,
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
) -> dict[str, Any]:
    servings = request.servings
    with get_connection() as connection:
        logged = connection.execute(
            f"""INSERT INTO meals
                    (name, calories, protein_g, carbohydrates_g, fat_g, eaten_at)
                SELECT name,
                    ROUND(calories * %s)::INTEGER,
                    protein_g * %s,
                    carbs_g * %s,
                    fat_g * %s,
                    CURRENT_TIMESTAMP
                FROM saved_meals WHERE id = %s
                RETURNING {MEAL_COLUMNS}""",
            (servings, servings, servings, servings, saved_meal_id),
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
