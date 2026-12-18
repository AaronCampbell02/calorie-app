"""Request models for manual Phase 1A CRUD."""

from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, Field


class MealInput(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    calories: int = Field(ge=0)
    protein_g: float = Field(default=0, ge=0)
    carbohydrates_g: float = Field(default=0, ge=0)
    fat_g: float = Field(default=0, ge=0)
    eaten_at: datetime | None = None


class WeighInInput(BaseModel):
    weight_kg: float = Field(gt=0, le=1000)
    measured_at: datetime | None = None


class ProfileInput(BaseModel):
    current_calorie_goal: int | None = Field(default=None, gt=0)
    target_weight_kg: float | None = Field(default=None, gt=0, le=1000)
    weekly_rate_kg: float | None = Field(default=None, gt=0, le=10)


class SavedMealInput(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    calories: int = Field(ge=0)
    protein_g: float = Field(default=0, ge=0)
    carbs_g: float = Field(default=0, ge=0)
    fat_g: float = Field(default=0, ge=0)


class SavedMealLogInput(BaseModel):
    servings: Decimal = Field(default=Decimal("1"), gt=0, allow_inf_nan=False)
