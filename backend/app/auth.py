"""Passcode authentication for the private API."""

import hmac
import os

from fastapi import Header, HTTPException


def require_passcode(x_app_passcode: str | None = Header(default=None)) -> None:
    expected = os.getenv("APP_PASSCODE")
    if not expected:
        raise HTTPException(status_code=503, detail="App passcode is not configured")
    if x_app_passcode is None or not hmac.compare_digest(x_app_passcode, expected):
        raise HTTPException(status_code=401, detail="Invalid app passcode")
