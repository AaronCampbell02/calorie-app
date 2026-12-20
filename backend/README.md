# Backend

## Configure and run

Install dependencies from the project root:

```powershell
python -m pip install -r backend/requirements.txt
```

Set `DATABASE_URL_UNPOOLED` to Neon direct connection URL and initialize the
schema. The script reads only the unpooled URL:

```powershell
$env:DATABASE_URL_UNPOOLED = "postgresql://..."
python backend/init_db.py
```

Set the pooled runtime URL and passcode, then start the API from the project
root. `APP_TIMEZONE` defaults to `UTC`; set it to an IANA timezone such as
`Europe/London` to define local meal dates, weight-log dates, and analysis ranges.
Set `GEMINI_API_KEY` to enable meal analysis. Photo analysis uses
`GEMINI_MODEL` (default `gemini-4-hydrogen`) and falls back to
`GEMINI_FALLBACK_MODEL` (default `gemini-3.5-flash-lite`). Text-only analysis
starts with the fallback model.

```powershell
$env:DATABASE_URL = "postgresql://..."
$env:APP_PASSCODE = "choose-a-private-passcode"
$env:APP_TIMEZONE = "Europe/London"
$env:GEMINI_API_KEY = "..."
# Optional model overrides:
# $env:GEMINI_MODEL = "gemini-4-hydrogen"
# $env:GEMINI_FALLBACK_MODEL = "gemini-3.5-flash-lite"
python -m uvicorn app.main:app --app-dir backend --reload
```

The app uses `DATABASE_URL` for runtime requests. Send `X-App-Passcode` on every
API request except `GET /api/health`. API documentation routes are disabled.
Saved meal templates are available through `GET/POST /api/saved-meals` and
`PUT/DELETE /api/saved-meals/{id}`. Log one with
`POST /api/saved-meals/{id}/log`; an optional JSON body such as
`{"servings": 1.5}` scales the logged nutrition, and omitted servings defaults
to `1`.
`POST /api/meals/analyze` accepts an optional multipart image, caption or text
description, optional short context `notes`, and optional refinement fields.
Uploaded bytes are processed in memory and never written to
the database or filesystem. Rerun `python backend/init_db.py` with
`DATABASE_URL_UNPOOLED` after updating an existing database. It creates the
analysis profile and unique-per-day `weight_logs` table, adds any missing meal
columns, and copies the latest legacy weigh-in for each local date into
`weight_logs` without overwriting existing weight logs.

`GET /api/analysis?range=30d` returns logged-day meal averages, formula and
adaptive TDEE estimates, and calorie/weight trend series. Supported ranges are
`7d`, `30d`, `90d`, and `1y`. `GET /api/weights?range=30d` lists weight logs;
`POST /api/weights` accepts `{"date":"YYYY-MM-DD","weight_kg":70.5}` and
upserts that date. `GET/PUT /api/profile` includes the Mifflin-St Jeor profile
fields alongside the existing calorie-goal fields.

## Smoke-test the endpoints locally

In a second PowerShell window, health is public:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/health
```

Use the passcode header for protected requests:

```powershell
$headers = @{ "X-App-Passcode" = "choose-a-private-passcode" }
Invoke-RestMethod http://127.0.0.1:8000/api/today -Headers $headers
Invoke-RestMethod http://127.0.0.1:8000/api/meals -Headers $headers
Invoke-RestMethod http://127.0.0.1:8000/api/weigh-ins -Headers $headers
Invoke-RestMethod http://127.0.0.1:8000/api/profile -Headers $headers
```

Create a meal, then use its returned `id` for `PUT` or `DELETE`:

```powershell
$meal = @{ name = "Lunch"; calories = 600; protein_g = 35; carbohydrates_g = 60; fat_g = 20 } | ConvertTo-Json
Invoke-RestMethod http://127.0.0.1:8000/api/meals -Method Post -Headers $headers -ContentType "application/json" -Body $meal
```

The remaining write routes accept JSON: `POST /api/weigh-ins` with
`weight_kg`, `PUT /api/weigh-ins/{id}` to edit a weigh-in, and `PUT /api/profile`
with `current_calorie_goal`, `target_weight_kg`, and `weekly_rate_kg`. Profile
measurements are in kilograms. Meal and weigh-in timestamps are optional ISO
8601 values; omitted timestamps use the current time.
