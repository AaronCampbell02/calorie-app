# Calora

A personal, all-in-one nutrition and weight management web app built for fast daily meal logging, adaptive maintenance estimates, and trend tracking across a single synced target.

## Features

- **Daily Meal & Macro Tracking:** Log meals with AI-assisted multimodal analysis (Google Gemini) and track daily calories against a unified target.
- **Retroactive Day Switching:** Navigate past days using a custom date switcher (with a 1 AM day-cutoff rule). Visible date updates immediately while cancelling stale in-flight requests via `AbortController`.
- **Unified Maintenance & Daily Target:** One source of truth shared across **Today**, **Profile**, and **Analysis**:
  - **Formula estimate:** Uses the Mifflin-St Jeor equation and your latest weigh-in.
  - **Adaptive estimate:** Switches automatically after 14+ logged days and weigh-ins spanning 14+ days, comparing your EMA-smoothed weight trend against average intake across logged days only.
  - **Daily Target:** Adjusts maintenance by your goal and weekly rate (`gain` / `lose` / `maintain`), unless a manual target override is set.
- **Analysis & Weight Management:** Switchable ranges (`7d`, `30d`, `90d`, `1y`), expected vs. actual trend metrics, and inline weigh-in logging with **Edit** and **Delete** (capped to the 7 newest entries by default with a **Show all / Show less** toggle).
- **Saved Meals:** Save frequent meals directly while logging them for quick reuse.
- **Installable PWA:** Includes a web app manifest, standalone launch mode, safe-area padding, and minimalist white balance-ring icons for iOS and Android home screens.

## Tech Stack

- **Frontend:** React, Vite, CSS (PWA-ready)
- **Backend:** FastAPI (Python), `psycopg`
- **Database:** PostgreSQL (Neon)
- **AI Integration:** Google Gemini API (`gemini-3.5-flash-lite`)
- **Deployment:** Vercel

## Project Structure

```text
calorie-app/
├── backend/
│   ├── app/
│   │   ├── main.py          # FastAPI routes
│   │   └── models.py        # Pydantic schemas
│   ├── init_db.py           # Database setup & migration script
│   └── requirements.txt
└── frontend/
    ├── public/
    │   ├── manifest.webmanifest
    │   └── *.png / *.svg    # Calora balance-ring app icons
    ├── index.html
    └── src/
        ├── App.jsx
        └── styles.css
```

## Setup & Environment Variables

Set the following environment variables (locally and in Vercel → **Settings → Environment Variables**):

| Variable | Description |
| :--- | :--- |
| `DATABASE_URL` | Pooled PostgreSQL connection string (used at runtime) |
| `DATABASE_URL_UNPOOLED` | Direct/unpooled PostgreSQL connection string (used by `init_db.py`) |
| `APP_TIMEZONE` | IANA timezone name (e.g., `Europe/London`) |
| `GEMINI_API_KEY` | Google Gemini API key for meal analysis |

### 1. Initialize / Migrate the Database

```powershell
python -m pip install "psycopg[binary]"
$env:DATABASE_URL_UNPOOLED="your_unpooled_postgres_url"
$env:APP_TIMEZONE="Europe/London"
python backend/init_db.py
```

*(Note: Re-running `init_db.py` on an existing database migrates legacy calorie goals into the manual target override field.)*

### 2. Frontend Build

```bash
cd frontend
npm install
npm run build
```

## API Overview

- `GET /api/today?date=YYYY-MM-DD` — Daily meals, totals, maintenance, and target for a given date
- `GET /api/profile` / `PUT /api/profile` — User profile details, goals, and target calculation
- `POST /api/weights` — Log or update (upsert) a weigh-in by date
- `DELETE /api/weights/{date}` — Remove a weigh-in entry
- `GET /api/analysis` — Range-filtered calorie averages, weight trend, and adaptive maintenance metrics
- `GET /api/saved-meals` — Saved meal presets

## Installing on Your Phone

- **iPhone (Safari):** Open the deployed URL → **Share** → **Add to Home Screen** → **Add**
- **Android (Chrome):** Open the deployed URL → **⋮ menu** → **Install app** / **Add to Home screen**

## Notes

- The internal browser storage key for app unlock remains `daywell-passcode` for compatibility with existing saved sessions.
