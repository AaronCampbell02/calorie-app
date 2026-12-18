CREATE TABLE IF NOT EXISTS profile (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    current_calorie_goal INTEGER
        CHECK (current_calorie_goal IS NULL OR current_calorie_goal > 0),
    target_weight_kg NUMERIC(7, 3)
        CHECK (target_weight_kg IS NULL OR target_weight_kg > 0),
    weekly_rate_kg NUMERIC(6, 3)
        CHECK (weekly_rate_kg IS NULL OR weekly_rate_kg > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE profile ADD COLUMN IF NOT EXISTS target_weight_kg NUMERIC(7, 3)
    CHECK (target_weight_kg IS NULL OR target_weight_kg > 0);
ALTER TABLE profile ADD COLUMN IF NOT EXISTS weekly_rate_kg NUMERIC(6, 3)
    CHECK (weekly_rate_kg IS NULL OR weekly_rate_kg > 0);

CREATE TABLE IF NOT EXISTS user_profile (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    sex TEXT CHECK (sex IS NULL OR sex IN ('male', 'female')),
    age SMALLINT CHECK (age IS NULL OR age BETWEEN 13 AND 120),
    height_cm NUMERIC(6, 2) CHECK (height_cm IS NULL OR height_cm BETWEEN 80 AND 250),
    activity_level TEXT CHECK (activity_level IS NULL OR activity_level IN
        ('sedentary', 'light', 'moderate', 'very', 'extra')),
    goal TEXT CHECK (goal IS NULL OR goal IN ('lose', 'maintain', 'gain')),
    target_rate_kg_per_week NUMERIC(6, 3)
        CHECK (target_rate_kg_per_week IS NULL OR target_rate_kg_per_week BETWEEN 0 AND 5),
    manual_calorie_target INTEGER
        CHECK (manual_calorie_target IS NULL OR manual_calorie_target > 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO user_profile (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS weight_logs (
    date DATE PRIMARY KEY,
    weight_kg NUMERIC(7, 3) NOT NULL CHECK (weight_kg > 0 AND weight_kg <= 1000),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);


CREATE TABLE IF NOT EXISTS meals (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
    calories INTEGER NOT NULL CHECK (calories >= 0),
    protein_g NUMERIC(7, 2) NOT NULL DEFAULT 0 CHECK (protein_g >= 0),
    carbohydrates_g NUMERIC(7, 2) NOT NULL DEFAULT 0 CHECK (carbohydrates_g >= 0),
    fat_g NUMERIC(7, 2) NOT NULL DEFAULT 0 CHECK (fat_g >= 0),
    fibre_g NUMERIC(7, 2) NOT NULL DEFAULT 0 CHECK (fibre_g >= 0),
    items_json JSONB,
    health_score INTEGER CHECK (health_score IS NULL OR health_score BETWEEN 0 AND 100),
    health_note TEXT,
    eaten_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE meals ADD COLUMN IF NOT EXISTS fibre_g NUMERIC(7, 2) NOT NULL DEFAULT 0 CHECK (fibre_g >= 0);
ALTER TABLE meals ADD COLUMN IF NOT EXISTS items_json JSONB;
ALTER TABLE meals ADD COLUMN IF NOT EXISTS health_score INTEGER CHECK (health_score IS NULL OR health_score BETWEEN 0 AND 100);
ALTER TABLE meals ADD COLUMN IF NOT EXISTS health_note TEXT;

CREATE INDEX IF NOT EXISTS meals_eaten_at_idx ON meals (eaten_at DESC);

CREATE TABLE IF NOT EXISTS saved_meals (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
    calories INTEGER NOT NULL CHECK (calories >= 0),
    protein_g NUMERIC(7, 2) NOT NULL DEFAULT 0 CHECK (protein_g >= 0),
    carbs_g NUMERIC(7, 2) NOT NULL DEFAULT 0 CHECK (carbs_g >= 0),
    fat_g NUMERIC(7, 2) NOT NULL DEFAULT 0 CHECK (fat_g >= 0),
    fibre_g NUMERIC(7, 2) NOT NULL DEFAULT 0 CHECK (fibre_g >= 0),
    items_json JSONB,
    health_score INTEGER CHECK (health_score IS NULL OR health_score BETWEEN 0 AND 100),
    health_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE saved_meals ADD COLUMN IF NOT EXISTS fibre_g NUMERIC(7, 2) NOT NULL DEFAULT 0 CHECK (fibre_g >= 0);
ALTER TABLE saved_meals ADD COLUMN IF NOT EXISTS items_json JSONB;
ALTER TABLE saved_meals ADD COLUMN IF NOT EXISTS health_score INTEGER CHECK (health_score IS NULL OR health_score BETWEEN 0 AND 100);
ALTER TABLE saved_meals ADD COLUMN IF NOT EXISTS health_note TEXT;

CREATE INDEX IF NOT EXISTS saved_meals_name_idx ON saved_meals (name);

CREATE TABLE IF NOT EXISTS weigh_ins (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    weight_kg NUMERIC(7, 3) NOT NULL CHECK (weight_kg > 0),
    measured_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS weigh_ins_measured_at_idx
    ON weigh_ins (measured_at DESC);
