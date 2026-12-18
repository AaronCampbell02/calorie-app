"""Runtime Neon connection helpers."""

import os

import psycopg
from fastapi import HTTPException
from psycopg.rows import dict_row


def get_connection() -> psycopg.Connection:
    """Open a runtime connection using Neon’s pooled DATABASE_URL."""
    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        raise HTTPException(status_code=503, detail="Database is not configured")

    try:
        return psycopg.connect(
            database_url,
            row_factory=dict_row,
            connect_timeout=5,
        )
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail="Database is unavailable") from exc
