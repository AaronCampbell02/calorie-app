"""Apply the initial schema using the direct, unpooled Neon URL."""

import os
from pathlib import Path

import psycopg


def main() -> None:
    database_url = os.getenv("DATABASE_URL_UNPOOLED")
    if not database_url:
        raise SystemExit("DATABASE_URL_UNPOOLED must be set to run the schema script")

    schema = Path(__file__).with_name("schema.sql").read_text(encoding="utf-8")
    try:
        with psycopg.connect(database_url, connect_timeout=10) as connection:
            connection.execute(schema, prepare=False)
            connection.execute(
                """INSERT INTO weight_logs (date, weight_kg)
                    SELECT local_date, weight_kg
                    FROM (
                        SELECT DISTINCT ON (local_date)
                            (measured_at AT TIME ZONE %s)::date AS local_date,
                            weight_kg
                        FROM weigh_ins
                        ORDER BY local_date, measured_at DESC
                    ) AS legacy_weights
                    ON CONFLICT (date) DO NOTHING""",
                (os.getenv("APP_TIMEZONE", "UTC"),),
            )
            connection.execute(
                """UPDATE user_profile AS current_profile
                    SET manual_calorie_target = legacy_profile.current_calorie_goal
                    FROM profile AS legacy_profile
                    WHERE current_profile.id = 1 AND legacy_profile.id = 1
                        AND current_profile.manual_calorie_target IS NULL
                        AND legacy_profile.current_calorie_goal IS NOT NULL"""
            )
    except psycopg.Error as exc:
        raise SystemExit(f"Schema initialization failed: {exc}") from exc

    print("Schema initialized successfully.")


if __name__ == "__main__":
    main()
