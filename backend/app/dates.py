"""Local-day boundaries for date-filtered API queries."""

import os
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException


def local_day_window(day: date | None = None) -> tuple[date, datetime, datetime]:
    timezone_name = os.getenv("APP_TIMEZONE", "UTC")
    try:
        app_timezone = ZoneInfo(timezone_name)
    except ZoneInfoNotFoundError as exc:
        raise HTTPException(status_code=500, detail="APP_TIMEZONE is invalid") from exc

    local_day = day or datetime.now(app_timezone).date()
    local_start = datetime.combine(local_day, time.min, tzinfo=app_timezone)
    local_end = datetime.combine(local_day + timedelta(days=1), time.min, tzinfo=app_timezone)
    return (
        local_day,
        local_start.astimezone(timezone.utc),
        local_end.astimezone(timezone.utc),
    )
