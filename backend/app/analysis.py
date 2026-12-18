"""Pure calculation helpers for calorie and weight analysis."""

from datetime import date, timedelta
from typing import Any


ACTIVITY_MULTIPLIERS = {
    "sedentary": 1.2,
    "light": 1.375,
    "moderate": 1.55,
    "very": 1.725,
    "extra": 1.9,
}


def formula_tdee(
    sex: str | None,
    age: int | None,
    height_cm: float | None,
    activity_level: str | None,
    weight_kg: float | None,
) -> float | None:
    """Return Mifflin-St Jeor TDEE when all required profile inputs exist."""
    if (
        sex not in {"male", "female"}
        or age is None
        or height_cm is None
        or activity_level not in ACTIVITY_MULTIPLIERS
        or weight_kg is None
    ):
        return None
    sex_constant = 5 if sex == "male" else -161
    bmr = (10 * weight_kg) + (6.25 * height_cm) - (5 * age) + sex_constant
    return round(bmr * ACTIVITY_MULTIPLIERS[activity_level])


def calculate_daily_target(
    maintenance_kcal: float | None,
    manual_calorie_target: int | None,
    goal: str | None,
    target_rate_kg_per_week: float | None,
) -> int | None:
    """Apply a profile goal adjustment, unless a manual target is set."""
    if manual_calorie_target is not None:
        return manual_calorie_target
    if (
        maintenance_kcal is None
        or goal not in {"lose", "maintain", "gain"}
        or target_rate_kg_per_week is None
    ):
        return None
    adjustment = float(target_rate_kg_per_week) * 7700 / 7
    if goal == "lose":
        adjustment = -adjustment
    elif goal == "maintain":
        adjustment = 0
    return round(maintenance_kcal + adjustment)


def adaptive_tdee_estimate(
    avg_calories: float | None,
    logged_days_count: int,
    weight_span_days: int,
    trend_start_kg: float | None,
    trend_end_kg: float | None,
) -> float | None:
    """Estimate TDEE from logged intake and EMA weight change when calibrated."""
    if (
        avg_calories is None
        or logged_days_count < 14
        or weight_span_days < 14
        or trend_start_kg is None
        or trend_end_kg is None
    ):
        return None
    return round(avg_calories - ((trend_end_kg - trend_start_kg) * 7700 / weight_span_days))


def build_weight_trend(
    start: date,
    end: date,
    weights: list[dict[str, Any]],
    alpha: float = 0.15,
) -> list[dict[str, Any]]:
    """Return a daily series with measurements and carried-forward EMA trend."""
    actual_by_day = {entry["date"]: float(entry["weight_kg"]) for entry in weights}
    trend: float | None = None
    series: list[dict[str, Any]] = []
    day = start
    while day <= end:
        actual = actual_by_day.get(day)
        if actual is not None:
            trend = actual if trend is None else (alpha * actual) + ((1 - alpha) * trend)
        series.append(
            {
                "date": day,
                "actual_kg": actual,
                "trend_kg": round(trend, 3) if trend is not None else None,
            }
        )
        day += timedelta(days=1)
    return series

