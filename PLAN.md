# Project plan

## Core flow

1. Log food photos, review the estimated macros on an editable screen, then save the meal.
2. Log daily weight. Calculate exponential trend weight with alpha `0.1`.
3. Adjust the weekly calorie target using approximately `7,700 kcal/kg`, clamped to `+/-150 kcal/week`.

## Data and access

Use Postgres tables for `profile`, `meals`, `weigh_ins`, and reusable `saved_meals` templates. Protect the app with a simple `APP_PASSCODE` authentication gate.

## Phases

1. **Phase 1A — Manual CRUD:** Build manual create, read, update, and delete flows; connect Neon; deploy the PWA and install it on iPhone.
   - **Phase 1B:** Build the mobile-first React + Vite PWA with passcode access and Today, Weigh-ins, and Profile views.
   - **Phase 1C:** Add reusable saved meal templates, quick logging, and template management.
2. **Phase 2A — Photo estimation:** Add in-memory photo upload and Gemini Structured Outputs for editable meal estimates, including fibre, per-item breakdowns, and food-quality health scores.
   - **Phase 2B:** Support text-only meal descriptions, explicit serving quantities, and creating saved templates directly from the AI review.
3. **Adaptive engine:** Implement trend weight and weekly calorie target adjustments; cover pure math functions with pytest unit tests.
4. **Charts and polish:** Add progress charts and finish usability and visual polish.
