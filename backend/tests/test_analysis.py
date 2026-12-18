import unittest
from datetime import date

from app.analysis import (
    adaptive_tdee_estimate,
    build_weight_trend,
    calculate_daily_target,
    formula_tdee,
)


class AnalysisMathTests(unittest.TestCase):
    def test_mifflin_st_jeor_uses_sex_and_activity(self):
        self.assertEqual(formula_tdee("male", 30, 180, "sedentary", 80), 2136)
        self.assertEqual(formula_tdee("female", 30, 180, "sedentary", 80), 1937)

    def test_formula_requires_complete_inputs(self):
        self.assertIsNone(formula_tdee("female", 30, 180, None, 80))

    def test_weight_trend_carries_ema_between_measurements(self):
        series = build_weight_trend(
            date(2026, 1, 1),
            date(2026, 1, 3),
            [
                {"date": date(2026, 1, 1), "weight_kg": 80},
                {"date": date(2026, 1, 3), "weight_kg": 82},
            ],
            alpha=0.5,
        )
        self.assertEqual([row["trend_kg"] for row in series], [80, 80, 81])

    def test_adaptive_tdee_requires_history_and_uses_7700_kcal_per_kg(self):
        self.assertIsNone(adaptive_tdee_estimate(2200, 13, 28, 80, 79.6))
        self.assertEqual(adaptive_tdee_estimate(2200, 14, 28, 80, 79.6), 2310)

    def test_daily_target_adjustments_and_manual_override(self):
        self.assertEqual(calculate_daily_target(2000, None, "lose", 0.5), 1450)
        self.assertEqual(calculate_daily_target(2000, None, "gain", 0.5), 2550)
        self.assertEqual(calculate_daily_target(2000, None, "maintain", 0.5), 2000)
        self.assertEqual(calculate_daily_target(2000, 1800, "gain", 1), 1800)
        self.assertIsNone(calculate_daily_target(None, None, "lose", 0.5))


if __name__ == "__main__":
    unittest.main()
