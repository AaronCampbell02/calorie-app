"""Request and response models for the calorie tracker API."""

from datetime import datetime
from decimal import Decimal

from typing import Any, Literal
from pydantic import BaseModel, Field
from datetime import date


class MealInput(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    calories: int = Field(ge=0)
    protein_g: float = Field(default=0, ge=0)
    carbohydrates_g: float = Field(default=0, ge=0)
    fat_g: float = Field(default=0, ge=0)
    fibre_g: float = Field(default=0, ge=0)
    items_json: list[dict[str, Any]] | None = None
    health_score: int | None = Field(default=None, ge=0, le=100)
    health_note: str | None = Field(default=None, max_length=300)
    eaten_at: datetime | None = None


class WeighInInput(BaseModel):
    weight_kg: float = Field(gt=0, le=1000)
    measured_at: datetime | None = None


class ProfileInput(BaseModel):
    current_calorie_goal: int | None = Field(default=None, gt=0)
    target_weight_kg: float | None = Field(default=None, gt=0, le=1000)
    weekly_rate_kg: float | None = Field(default=None, gt=0, le=10)
    sex: Literal["male", "female"] | None = None
    age: int | None = Field(default=None, ge=13, le=120)
    height_cm: float | None = Field(default=None, ge=80, le=250)
    activity_level: Literal["sedentary", "light", "moderate", "very", "extra"] | None = None
    goal: Literal["lose", "maintain", "gain"] | None = None
    target_rate_kg_per_week: float | None = Field(default=None, ge=0, le=5)
    manual_calorie_target: int | None = Field(default=None, gt=0)


class WeightLogInput(BaseModel):
    date: date
    weight_kg: float = Field(gt=0, le=1000)


class SavedMealInput(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    calories: int = Field(ge=0)
    protein_g: float = Field(default=0, ge=0)
    carbs_g: float = Field(default=0, ge=0)
    fat_g: float = Field(default=0, ge=0)
    fibre_g: float = Field(default=0, ge=0)
    items_json: list[dict[str, Any]] | None = None
    health_score: int | None = Field(default=None, ge=0, le=100)
    health_note: str | None = Field(default=None, max_length=300)


class SavedMealLogInput(BaseModel):
    servings: Decimal = Field(default=Decimal("1"), gt=0, allow_inf_nan=False)


class MealItemAnalysis(BaseModel):
    name: str
    portion: str
    calories: int = Field(ge=0)
    protein_g: float = Field(ge=0)
    carbs_g: float = Field(ge=0)
    fat_g: float = Field(ge=0)
    fibre_g: float = Field(ge=0)


class ClarifyingQuestion(BaseModel):
    id: str
    question: str
    options: list[str]


class MealAnalysisResult(BaseModel):
    meal_name: str
    portion_notes: str = Field(max_length=500)
    calories: int = Field(ge=0)
    protein_g: float = Field(ge=0)
    carbs_g: float = Field(ge=0)
    fat_g: float = Field(ge=0)
    fibre_g: float = Field(ge=0)
    items: list[MealItemAnalysis]
    health_score: int = Field(ge=0, le=100)
    health_note: str = Field(max_length=300)
    assumptions: list[str]
    clarifying_questions: list[ClarifyingQuestion] = Field(max_length=3)
