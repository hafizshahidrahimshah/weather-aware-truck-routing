from django.test import SimpleTestCase

from planner.risk import Risk, rain_risk, recommend, snow_risk, summarize, weather_risk, wind_risk

LOW, MODERATE, HIGH, SEVERE, NO_TRAVEL = Risk


class RiskLevelTests(SimpleTestCase):
    def test_wind_and_load(self):
        cases = [
            (24.9, 10_000, LOW),
            (25, 10_000, MODERATE),
            (34.9, 80_000, MODERATE),   # load rules only start at 35 mph
            (35, 40_000, HIGH),         # exactly 40,000 is not "over 40,000"
            (35, 40_001, SEVERE),
            (45, 30_000, SEVERE),       # exactly 30,000 is not "over 30,000"
            (45, 30_001, NO_TRAVEL),
            (54.9, 30_000, SEVERE),
            (55, 0, NO_TRAVEL),
        ]
        for mph, load, expected in cases:
            with self.subTest(mph=mph, load=load):
                self.assertEqual(wind_risk(mph, load), expected)

    def test_rain(self):
        cases = [(0, LOW), (0.09, LOW), (0.10, MODERATE), (0.25, HIGH),
                 (0.50, SEVERE), (1.00, SEVERE), (1.01, NO_TRAVEL)]
        for rate, expected in cases:
            with self.subTest(rate=rate):
                self.assertEqual(rain_risk(rate), expected)

    def test_snow(self):
        cases = [(0, LOW), (0.49, LOW), (0.5, MODERATE), (1.0, HIGH),
                 (2.0, SEVERE), (3.0, SEVERE), (3.1, NO_TRAVEL)]
        for rate, expected in cases:
            with self.subTest(rate=rate):
                self.assertEqual(snow_risk(rate), expected)

    def test_worst_condition_wins(self):
        self.assertEqual(weather_risk({"wind": 10, "rain": 0.6, "snow": 0}, 10_000), SEVERE)

    def test_missing_forecast_is_unknown_not_low(self):
        self.assertIsNone(weather_risk(None, 10_000))


def route(id, no_travel=0, severe=0, high=0, average=0.0, minutes=600):
    return {"id": id, "no_travel_miles": no_travel, "severe_miles": severe,
            "high_miles": high, "average_risk": average, "duration_minutes": minutes}


class RecommendationTests(SimpleTestCase):
    def assertBest(self, expected, *routes):
        best, _ = recommend(list(routes))
        self.assertEqual(best and best["id"], expected)

    def test_order_of_preference(self):
        self.assertBest("B", route("A", severe=10, minutes=500), route("B", high=90, minutes=900))
        self.assertBest("B", route("A", high=20, average=1.0), route("B", high=10, average=2.0))
        self.assertBest("B", route("A", average=0.9, minutes=600), route("B", average=0.5, minutes=700))
        self.assertBest("B", route("A", minutes=601), route("B", minutes=600))

    def test_never_recommends_no_travel(self):
        self.assertBest("B", route("A", no_travel=5), route("B", severe=50))
        self.assertBest(None, route("A", no_travel=5), route("B", no_travel=1))

    def test_reason_compares_with_the_fastest_route(self):
        fast, calm = route("A", high=20, minutes=600), route("B", minutes=609)
        _, reason = recommend([fast, calm, route("C", minutes=700)])
        self.assertEqual(reason, "Route A is 9 min faster, but has 20 High miles, against 0 on this one.")

    def test_no_forecast_means_no_recommendation(self):
        self.assertBest(None, route("A", average=None))

    def test_average_is_weighted_by_miles(self):
        summary = summarize([
            {"risk": LOW, "miles_covered": 90},
            {"risk": SEVERE, "miles_covered": 10},
            {"risk": None, "miles_covered": 5},
        ])
        self.assertEqual(summary["average_risk"], 0.3)
        self.assertEqual(summary["unknown_miles"], 5)
