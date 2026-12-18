# Project plan

## Core flow

1. Log food photos, review the estimated macros on an editable screen, then save the meal.
2. Log daily weight. Calculate exponential trend weight with alpha `0.15`.
3. Compare logged calorie intake with formula and adaptive TDEE estimates using approximately `7,700 kcal/kg`.

## Data and access

Use Postgres tables for `profile`, `user_profile`, `meals`, `weigh_ins`, unique-per-day `weight_logs`, and reusable `saved_meals` templates. Protect the app with a simple `APP_PASSCODE` authentication gate.

## Phases

1. **Phase 1A — Manual CRUD:** Build manual create, read, update, and delete flows; connect Neon; deploy the PWA and install it on iPhone.
   - **Phase 1B:** Build the mobile-first React + Vite PWA with passcode access and Today, Weigh-ins, and Profile views.
   - **Phase 1C:** Add reusable saved meal templates, quick logging, and template management.
2. **Phase 2A — Photo estimation:** Add in-memory photo upload and Gemini Structured Outputs for editable meal estimates, including fibre, per-item breakdowns, and food-quality health scores.
   - **Phase 2B:** Support text-only meal descriptions, explicit serving quantities, and creating saved templates directly from the AI review.
3. **Phase 3 — Analysis:** Capture profile details for Mifflin-St Jeor formula TDEE, log one weight per local date, smooth weight with EMA, estimate adaptive TDEE after sufficient meal and weight history, and show calorie/weight trends in the Analysis tab.
4. **Future adaptive targets:** Consider weekly calorie target adjustments after the analysis estimates have been validated; cover pure math functions with unit tests.
