# Project guidance

## Project

- Personal, mobile-first calorie and adaptive weight tracker PWA for iPhone.
- `frontend/`: React + Vite.
- `backend/`: Python (FastAPI or Flask; framework choice is open).
- Deploy as one project using Vercel Services, routing `/api/*` to the backend.
- Database: Neon Postgres. Use pooled `DATABASE_URL` for app queries and direct `DATABASE_URL_UNPOOLED` for migrations.
- AI: Python `google-genai` SDK calling `gemini-3.8-flash` with Structured Outputs for meal photo estimation.
- See `PLAN.md` for architecture, schema, and phase details.

## Rules

- Never use live `getUserMedia` camera streams. Use `<input type="file" accept="image/*" capture="environment">` and resize images client-side before upload.
- Never expose API keys or database URLs in frontend code.
- Ask before adding dependencies or changing deployment configuration.
- Keep changes scoped to the requested task and endpoints small.
- Pure math functions (including trend weight and calorie adjustments) must have unit tests.
