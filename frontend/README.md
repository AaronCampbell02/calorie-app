# Frontend (Phase 1B)

The app uses React and Vite with plain CSS. No UI or icon libraries are used.

## Run locally

Create the Python environment once from the repository root:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
```

Start FastAPI in one terminal after setting `DATABASE_URL` and `APP_PASSCODE`:

```powershell
$env:DATABASE_URL = "postgresql://..."
$env:APP_PASSCODE = "choose-a-private-passcode"
$env:APP_TIMEZONE = "Europe/London"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload
```

In another terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open the local Vite URL (normally `http://localhost:5173`). The `/api` dev
proxy forwards requests to FastAPI at `http://127.0.0.1:8000`. The app prompts
for the passcode and remembers it in this browser's `localStorage` until sign
out.

Build the static PWA bundle with:

```powershell
npm run build
```

## Deployment assumptions

The root `vercel.json` uses Vercel Services: `frontend/` builds to `dist`,
`backend/` exposes the FastAPI app, `/api/*` routes to the backend, and other
paths route to the frontend SPA. In Vercel project settings, select the
**Services** framework preset and use the repository root as the project root.
Vercel Services is a platform feature that must be enabled for the account.
Configure `DATABASE_URL`, `APP_PASSCODE`, and `APP_TIMEZONE` as server
environment variables in Vercel; do not add them to Vite-prefixed variables.

The frontend expects the backend routes documented in `backend/README.md`.
Rerun `python backend/init_db.py` with `DATABASE_URL_UNPOOLED` after updating an
existing database so the profile target columns are added.
