"""In-memory Gemini meal analysis with structured results and model fallback."""

import json
import logging
import os
from decimal import Decimal

from fastapi import HTTPException
from google import genai
from google.genai import errors, types

from .models import MealAnalysisResult

logger = logging.getLogger(__name__)

PROMPT = """Estimate the foods and nutrition in the provided meal photo, text description, or both. Support photo-only, photo plus caption, and text-only descriptions such as restaurant meals or drinks at a bar. Treat explicit quantities in the caption literally (for example, 'I had 2 of these', 'half portion', or '2 pints'); do not estimate only one serving when a quantity is stated.

For a photo, estimate portions visually before estimating nutrition. Use the plate, bowl, cutlery, or a visible hand as a scale reference. Judge how full or heaped each portion is and estimate realistic gram weights for every visible component, including dense foods and toppings. Never fall back to a generic single-serving size when the photo shows a larger or denser portion. Include each component's estimated grams in its item portion field.

Account for likely cooking fats, sauces, and dressings visible in the photo. Treat sheen, frying, browning, or a visible dressing as evidence of oil, butter, or sauce unless the user says otherwise; estimate the likely amount and include its weight and nutrition as a component. Do not omit these calories just because the fat itself is not separately visible.

Calculate every item's calories, protein, carbohydrates, fat, and fibre strictly from that item's estimated gram weight. The item breakdown is the source of truth for nutrition totals. All macro amounts are grams. Return plausible estimates, not false precision. Also return one concise portion_notes string summarizing the estimated weights and any material oil, sauce, or dressing, for example: 'Est: 300g cooked rice, 220g chicken thighs, ~1 tbsp oil'.

When a text-only quantity is vague, use a realistic standard UK supermarket or home portion rather than assuming a large restaurant serving. Examples: dips such as hummus default to about 2 tablespoons / 30 g for the meal as a whole, not 30 g per slice of bread; a slice of ciabatta defaults to about 45-50 g. Only multiply a spread or dip by the number of slices when the user explicitly says that amount was used on each slice or otherwise specifies a per-slice quantity. Apply similar sensible household portions to other unspecified foods, and state any material portion assumptions clearly in the assumptions array.

Score food quality from 0 to 100 while ignoring calorie quantity; consider whole versus processed foods, fibre, protein quality, micronutrients, added sugars, and saturated fat. Give one concise sentence explaining the score. List short assumptions. Ask no more than three useful questions only when a missing detail would materially change the estimate. On a refinement pass, return an empty clarifying_questions array. Do not include a confidence rating or extra fields. This is an estimate, not medical advice."""


def _result_from_response(response: object, refining: bool) -> MealAnalysisResult:
    response_text = getattr(response, "text", None)
    if not response_text:
        raise ValueError("Gemini returned an empty response")

    result = MealAnalysisResult.model_validate_json(response_text)
    if refining:
        result = result.model_copy(update={"clarifying_questions": []})
    return result.model_copy(
        update={
            "calories": sum(item.calories for item in result.items),
            "protein_g": float(
                sum((Decimal(str(item.protein_g)) for item in result.items), Decimal(0))
            ),
            "carbs_g": float(
                sum((Decimal(str(item.carbs_g)) for item in result.items), Decimal(0))
            ),
            "fat_g": float(
                sum((Decimal(str(item.fat_g)) for item in result.items), Decimal(0))
            ),
            "fibre_g": float(
                sum((Decimal(str(item.fibre_g)) for item in result.items), Decimal(0))
            ),
        }
    )


def _raise_analysis_error(exc: Exception, model: str) -> None:
    if isinstance(exc, errors.APIError):
        safe_message = str(exc).lower()
        if exc.code == 429:
            raise HTTPException(
                status_code=503,
                detail=(
                    "Gemini rate limit (APIError, upstream status 429). "
                    "Please try again shortly."
                ),
            ) from exc
        if exc.code in (408, 504):
            raise HTTPException(
                status_code=504,
                detail=f"Gemini request timed out (APIError, upstream status {exc.code}).",
            ) from exc
        if exc.code in (401, 403):
            raise HTTPException(
                status_code=502,
                detail=(
                    f"Gemini authentication failed (APIError, upstream status {exc.code}). "
                    "Check GEMINI_API_KEY permissions."
                ),
            ) from exc
        if "api key" in safe_message or "api_key" in safe_message:
            raise HTTPException(
                status_code=502,
                detail=(
                    f"Gemini rejected GEMINI_API_KEY (APIError, upstream status {exc.code}). "
                    "Check the configured key."
                ),
            ) from exc
        if exc.code == 404:
            raise HTTPException(
                status_code=502,
                detail=(
                    f"Gemini model '{model}' was not found "
                    f"(APIError, upstream status {exc.code}). "
                    "Check GEMINI_MODEL and GEMINI_FALLBACK_MODEL."
                ),
            ) from exc
        if "model" in safe_message and any(
            marker in safe_message for marker in ("not found", "unknown", "unsupported")
        ):
            raise HTTPException(
                status_code=502,
                detail=(
                    f"Gemini model '{model}' is unavailable "
                    f"(APIError, upstream status {exc.code}). "
                    "Check GEMINI_MODEL and GEMINI_FALLBACK_MODEL."
                ),
            ) from exc
        raise HTTPException(
            status_code=502,
            detail=(
                f"Gemini API request failed (APIError, upstream status {exc.code}). "
                "Check GEMINI_API_KEY and configured model names."
            ),
        ) from exc

    if isinstance(exc, (TimeoutError, ConnectionError)) or "timeout" in type(exc).__name__.lower():
        raise HTTPException(
            status_code=504,
            detail=f"Gemini request failed ({type(exc).__name__}; timeout or connection issue).",
        ) from exc
    if isinstance(exc, (ValueError, json.JSONDecodeError)):
        raise HTTPException(
            status_code=502,
            detail=f"Gemini returned invalid JSON/schema ({type(exc).__name__}).",
        ) from exc
    raise HTTPException(
        status_code=502,
        detail=f"Gemini request failed ({type(exc).__name__}). Check backend logs.",
    ) from exc


def analyze_photo(
    image_bytes: bytes | None,
    mime_type: str | None,
    caption: str | None,
    previous: object | None,
    answers: object | None,
    notes: str | None = None,
) -> MealAnalysisResult:
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise HTTPException(status_code=503, detail="Meal photo analysis is not configured")

    primary_model = os.getenv("GEMINI_MODEL", "gemini-4-hydrogen").strip()
    fallback_model = os.getenv("GEMINI_FALLBACK_MODEL", "gemini-3.5-flash-lite").strip()
    if not primary_model:
        primary_model = "gemini-4-hydrogen"
    if not fallback_model:
        fallback_model = "gemini-3.5-flash-lite"

    prompt = PROMPT
    if caption:
        prompt += f"\nUser caption: {caption[:1000]}"
    if notes:
        prompt += f"\nUser notes: {notes[:500]}"
    refining = previous is not None or answers is not None
    if refining:
        prompt += (
            "\nRefine the previous estimate using the answers. Return an empty "
            "clarifying_questions array.\nPrevious estimate: "
            + json.dumps(previous, ensure_ascii=False)[:12000]
            + "\nAnswers: "
            + json.dumps(answers, ensure_ascii=False)[:4000]
        )

    contents: list[object] = [prompt]
    if image_bytes is not None and mime_type is not None:
        contents.append(types.Part.from_bytes(data=image_bytes, mime_type=mime_type))

    model_order = (
        [primary_model, fallback_model]
        if image_bytes is not None
        else [fallback_model, primary_model]
    )
    model_order = list(dict.fromkeys(model_order))
    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(timeout=30_000),
    )

    last_error: Exception | None = None
    last_model = model_order[0]
    for index, model in enumerate(model_order):
        last_model = model
        try:
            response = client.models.generate_content(
                model=model,
                contents=contents,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=MealAnalysisResult,
                    temperature=0,
                ),
            )
            return _result_from_response(response, refining)
        except Exception as exc:
            last_error = exc
            if index < len(model_order) - 1:
                logger.warning(
                    "Gemini meal analysis failed (model=%s); retrying with %s",
                    model,
                    model_order[index + 1],
                    exc_info=True,
                )
            else:
                logger.exception("Gemini meal analysis failed (model=%s)", model)

    assert last_error is not None
    _raise_analysis_error(last_error, last_model)
    raise AssertionError("unreachable")
