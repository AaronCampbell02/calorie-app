"""In-memory Gemini photo analysis with a structured result."""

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

When a quantity is vague, use a realistic standard UK supermarket or home portion rather than assuming a large restaurant serving. Examples: dips such as hummus default to about 2 tablespoons / 30 g for the meal as a whole, not 30 g per slice of bread; a slice of ciabatta defaults to about 45-50 g. Only multiply a spread or dip by the number of slices when the user explicitly says that amount was used on each slice or otherwise specifies a per-slice quantity. Apply similar sensible household portions to other unspecified foods, and state any material portion assumptions clearly in the assumptions array.

For every item, first estimate its amount in grams and include that estimate in the item's portion field (include a familiar measure too, such as '2 tbsp, about 30 g' or '1 slice, about 48 g'). Then estimate that item's calories, protein, carbohydrates, fat, and fibre from the estimated amount. The item breakdown is the source of truth for nutrition totals. All macro amounts are grams. Return plausible estimates, not false precision. Score food quality from 0 to 100 while ignoring calorie quantity; consider whole versus processed foods, fibre, protein quality, micronutrients, added sugars, and saturated fat. Give one concise sentence explaining the score. List short assumptions. Ask no more than three useful questions only when a missing detail would materially change the estimate. On a refinement pass, return an empty clarifying_questions array. Do not include a confidence rating or extra fields. This is an estimate, not medical advice."""


def analyze_photo(
    image_bytes: bytes | None,
    mime_type: str | None,
    caption: str | None,
    previous: object | None,
    answers: object | None,
) -> MealAnalysisResult:
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise HTTPException(status_code=503, detail="Meal photo analysis is not configured")

    model = os.getenv("GEMINI_MODEL", "gemini-3.8-flash")
    prompt = PROMPT
    if caption:
        prompt += f"\nUser caption: {caption[:1000]}"
    refining = previous is not None or answers is not None
    if refining:
        prompt += (
            "\nRefine the previous estimate using the answers. Return an empty "
            "clarifying_questions array.\nPrevious estimate: "
            + json.dumps(previous, ensure_ascii=False)[:12000]
            + "\nAnswers: "
            + json.dumps(answers, ensure_ascii=False)[:4000]
        )

    try:
        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(timeout=30_000),
        )
        contents: list[object] = [prompt]
        if image_bytes is not None and mime_type is not None:
            contents.append(types.Part.from_bytes(data=image_bytes, mime_type=mime_type))
        response = client.models.generate_content(
            model=model,
            contents=contents,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=MealAnalysisResult,
                temperature=0,
            ),
        )
        if not response.text:
            raise ValueError("Gemini returned an empty response")
        result = MealAnalysisResult.model_validate_json(response.text)
        if refining:
            result = result.model_copy(update={"clarifying_questions": []})
        result = result.model_copy(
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
        return result
    except errors.APIError as exc:
        logger.exception(
            "Gemini meal analysis failed (model=%s, upstream_status=%s)",
            model,
            exc.code,
        )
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
                    "Gemini model was not found (APIError, upstream status 404). "
                    "Check GEMINI_MODEL."
                ),
            ) from exc
        if "model" in safe_message and any(
            marker in safe_message for marker in ("not found", "unknown", "unsupported")
        ):
            raise HTTPException(
                status_code=502,
                detail=(
                    f"Gemini model is unavailable (APIError, upstream status {exc.code}). "
                    "Check GEMINI_MODEL."
                ),
            ) from exc
        raise HTTPException(
            status_code=502,
            detail=(
                f"Gemini API request failed (APIError, upstream status {exc.code}). "
                "Check GEMINI_API_KEY and GEMINI_MODEL."
            ),
        ) from exc
    except (TimeoutError, ConnectionError) as exc:
        logger.exception("Gemini meal analysis failed (model=%s)", model)
        raise HTTPException(
            status_code=504,
            detail=f"Gemini request failed ({type(exc).__name__}; timeout or connection issue).",
        ) from exc
    except (ValueError, json.JSONDecodeError) as exc:
        logger.exception("Gemini returned invalid JSON/schema (model=%s)", model)
        raise HTTPException(
            status_code=502,
            detail=f"Gemini returned invalid JSON/schema ({type(exc).__name__}).",
        ) from exc
    except Exception as exc:
        logger.exception("Gemini meal analysis failed (model=%s)", model)
        if "timeout" in type(exc).__name__.lower():
            raise HTTPException(
                status_code=504,
                detail=f"Gemini request timed out ({type(exc).__name__}).",
            ) from exc
        raise HTTPException(
            status_code=502,
            detail=f"Gemini request failed ({type(exc).__name__}). Check backend logs.",
        ) from exc
