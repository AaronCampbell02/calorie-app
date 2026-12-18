"""In-memory Gemini photo analysis with a structured result."""

import json
import os

from fastapi import HTTPException
from google import genai
from google.genai import errors, types

from .models import MealAnalysisResult


PROMPT = """Estimate the foods and nutrition in the provided meal photo, text description, or both. Support photo-only, photo plus caption, and text-only descriptions such as restaurant meals or drinks at a bar. Treat explicit quantities in the caption literally when estimating totals and items (for example, 'I had 2 of these', 'half portion', or '2 pints'); do not estimate only one serving when the user states a quantity. Return plausible estimates, not false precision. All macro amounts are grams. Include a per-item portion description and macro breakdown. The top-level totals should equal the sum of the items, rounded sensibly. Score food quality from 0 to 100 while ignoring calorie quantity; consider whole versus processed foods, fibre, protein quality, micronutrients, added sugars, and saturated fat. Give one concise sentence explaining the score. List short assumptions. Ask no more than three useful questions only when a missing detail would materially change the estimate. On a refinement pass, return an empty clarifying_questions array. Do not include a confidence rating or extra fields. This is an estimate, not medical advice."""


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
                temperature=0.2,
            ),
        )
        if not response.text:
            raise ValueError("Gemini returned an empty response")
        result = MealAnalysisResult.model_validate_json(response.text)
        if refining:
            result = result.model_copy(update={"clarifying_questions": []})
        return result
    except errors.APIError as exc:
        if exc.code == 429:
            raise HTTPException(
                status_code=503,
                detail="Meal analysis is busy right now. Please try again shortly.",
            ) from exc
        if exc.code in (408, 504):
            raise HTTPException(
                status_code=504,
                detail="Meal analysis timed out. Try again with the photo.",
            ) from exc
        raise HTTPException(
            status_code=502,
            detail="Meal analysis could not be completed. Please try again.",
        ) from exc
    except (TimeoutError, ConnectionError) as exc:
        raise HTTPException(
            status_code=504,
            detail="Meal analysis timed out. Try again with the photo.",
        ) from exc
    except (ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=502,
            detail="Meal analysis returned an unreadable result. Please try again.",
        ) from exc
    except Exception as exc:
        if "timeout" in type(exc).__name__.lower():
            raise HTTPException(
                status_code=504,
                detail="Meal analysis timed out. Try again with the photo.",
            ) from exc
        raise HTTPException(
            status_code=502,
            detail="Meal analysis could not be completed. Please try again.",
        ) from exc
