"""Local-day boundaries for date-filtered API queries."""

import os
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException


def local_day_window(day: date | None = None) -> tuple[date, datetime, datetime]:
    app_timezone = _app_timezone()

    local_day = day or datetime.now(app_timezone).date()
    local_start = datetime.combine(local_day, time.min, tzinfo=app_timezone)
    local_end = datetime.combine(local_day + timedelta(days=1), time.min, tzinfo=app_timezone)
    return (
        local_day,
        local_start.astimezone(timezone.utc),
        local_end.astimezone(timezone.utc),
    )


def local_datetime_on_day(day: date, reference: datetime | None = None) -> datetime:
    app_timezone = _app_timezone()
    if reference is None:
        local_time = datetime.now(app_timezone).timetz().replace(tzinfo=None)
    elif reference.tzinfo is None:
        local_time = reference.timetz().replace(tzinfo=None)
    else:
        local_time = reference.astimezone(app_timezone).timetz().replace(tzinfo=None)
    return datetime.combine(day, local_time, tzinfo=app_timezone)


def local_date_for_datetime(value: datetime | None = None) -> date:
    app_timezone = _app_timezone()
    if value is None:
        return datetime.now(app_timezone).date()
    if value.tzinfo is None:
        return value.date()
    return value.astimezone(app_timezone).date()


def _app_timezone() -> ZoneInfo:
    timezone_name = os.getenv("APP_TIMEZONE", "UTC")
    try:
        return ZoneInfo(timezone_name)
    except ZoneInfoNotFoundError as exc:
        raise HTTPException(status_code=500, detail="APP_TIMEZONE is invalid") from exc
