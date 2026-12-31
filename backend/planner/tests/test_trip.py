from collections import Counter
from unittest.mock import patch

import requests
from django.core.cache import cache
from django.test import SimpleTestCase

from planner import routing, services, weather
from planner.checkpoints import build_checkpoints
from planner.geo import decode_polyline, miles_between
from planner.risk import Risk
from planner.routing import build_route


def straight_road(miles=100, hours=2, lat=40.0):
    """A road going east, 100 miles in 2 hours unless told otherwise."""
    degree = miles_between((lat, -90), (lat, -89))
    points = [(lat, -90 + miles / degree * i / 50) for i in range(51)]
    return build_route([(points, hours * 3600, "I 80")])


class CheckpointTests(SimpleTestCase):
    def test_spacing_and_arrival_times(self):
        points = build_checkpoints(straight_road(), 25, departure_ts=0)
        self.assertEqual([round(p["mile"]) for p in points], [0, 25, 50, 75, 100])
        self.assertEqual([round(p["eta"] / 60) for p in points], [0, 30, 60, 90, 120])

    def test_destination_is_added_and_miles_add_up(self):
        points = build_checkpoints(straight_road(miles=110), 50, departure_ts=0)
        self.assertEqual([round(p["mile"]) for p in points], [0, 50, 100, 110])
        self.assertAlmostEqual(sum(p["miles_covered"] for p in points), 110, places=1)

    def test_slow_and_fast_roads_get_their_own_speed(self):
        a, b, c = (40, -90), (40, -89.5), (40, -89)
        route = build_route([([a, b], 3600, "Main St"), ([b, c], 1800, "I 80")])
        self.assertEqual(route.seconds, [0, 3600, 5400])


class PolylineTests(SimpleTestCase):
    def test_known_example(self):
        # The example from Google's polyline documentation.
        points = decode_polyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@", precision=5)
        self.assertEqual(points, [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)])


class WeatherTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def test_open_meteo_rain_belongs_to_the_hour_before(self):
        forecast = weather.parse_open_meteo({
            "time": [0, 3600, 7200],
            "wind_speed_10m": [10, 20, 15],
            "rain": [9, 0.2, 0.4],
            "showers": [9, 0.1, 0],
            "snowfall": [9, 0, 1],
        })
        self.assertAlmostEqual(forecast[0]["rain"], 0.3)
        self.assertEqual(forecast[0]["wind"], 20)
        self.assertEqual(forecast[3600]["snow"], 1)
        self.assertNotIn(7200, forecast)

    def test_met_norway_units_and_six_hour_blocks(self):
        def entry(time, wind, period, amount, symbol):
            return {"time": time, "data": {
                "instant": {"details": {"wind_speed": wind}},
                period: {"summary": {"symbol_code": symbol},
                         "details": {"precipitation_amount": amount}}}}

        forecast = weather.parse_met_norway([
            entry("1970-01-01T00:00:00Z", 10, "next_1_hours", 25.4, "rain"),
            entry("1970-01-01T01:00:00Z", 0, "next_6_hours", 25.4 * 6, "heavysnow"),
        ])
        self.assertAlmostEqual(forecast[0]["wind"], 22.4, places=1)
        self.assertAlmostEqual(forecast[0]["rain"], 1.0)
        self.assertAlmostEqual(forecast[6 * 3600]["snow"], 7.0)
        self.assertEqual(len(forecast), 7)

    def test_backup_is_used_when_open_meteo_refuses(self):
        refused = requests.HTTPError("429")
        with patch.object(weather, "fetch_open_meteo", side_effect=refused), \
                patch.object(weather, "fetch_met_norway", return_value={(1, 2): {}}):
            _, source = weather.get_forecasts([(1, 2)])
        self.assertEqual(source, "MET Norway")


class RoutingTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def test_detours_fill_up_to_three_routes(self):
        replies = iter([straight_road(lat=40), straight_road(lat=41), straight_road(lat=42)])
        routes = routing.find_three(lambda *args: [next(replies)], (40, -90), (40, -88), 0)
        self.assertEqual(len(routes), 3)

    def test_copies_of_the_same_route_are_dropped(self):
        routes = routing.find_three(lambda *args: [straight_road()], (40, -90), (40, -88), 0)
        self.assertEqual(len(routes), 1)

    def test_a_copy_is_found_even_with_few_shape_points(self):
        # Two points 500 miles apart describe the same road as 51 points.
        detailed = straight_road(miles=500, hours=8)
        sparse = build_route([([detailed.points[0], detailed.points[-1]], 28_800, "I 80")])
        self.assertTrue(routing.nearly_same(detailed, sparse, near_miles=10))
        self.assertFalse(routing.nearly_same(detailed, straight_road(miles=500, hours=8, lat=41)))

    def test_long_trips_are_split_into_stages(self):
        stops = routing.pick_stops(straight_road(miles=2000, hours=33))
        gaps = [miles_between(a, b) for a, b in zip(stops, stops[1:])]
        self.assertEqual(len(gaps), 3)
        self.assertLess(max(gaps), routing.MAX_REQUEST_MILES)

    def test_long_trips_never_send_a_request_over_the_limit(self):
        start, end = (47.6, -122.3), (46.9, -96.8)
        road = build_route([([start, (46, -110), end], 80_000, "I 90")])
        sent = []

        def fake_request(a, b, load_lb, alternates=0):
            a, b = (a["lat"], a["lon"]), (b["lat"], b["lon"])
            sent.append(miles_between(a, b))
            return [(a, b)]

        with patch.object(routing, "ask_osrm", return_value=[road]), \
                patch.object(routing, "request_valhalla", side_effect=fake_request), \
                patch.object(routing, "valhalla_pieces", side_effect=lambda t: [(list(t), 40_000, "I 90")]):
            routes, truck_mode = routing.get_routes(start, end, 0)
        self.assertTrue(truck_mode)
        self.assertLess(max(sent), routing.MAX_REQUEST_MILES)
        self.assertEqual(routes[0].total_seconds, 80_000)

    def test_a_failed_detour_moves_on_to_the_next_one(self):
        replies = iter([straight_road(lat=40), None, straight_road(lat=41), straight_road(lat=42)])

        def ask(*args):
            route = next(replies)
            if route is None:
                raise routing.RoutingError("no road here")
            return [route]

        self.assertEqual(len(routing.find_three(ask, (40, -90), (40, -88), 0)), 3)

    def test_routes_with_the_same_main_roads_get_different_names(self):
        a, b = straight_road(), straight_road()
        a.road_miles = Counter({"I 80": 60, "I 76": 30, "I 88": 10})
        b.road_miles = Counter({"I 80": 60, "I 76": 30, "US 20": 10})
        routing.name_routes([a, b])
        self.assertEqual([a.name, b.name], ["I 80 and I 88", "I 80 and US 20"])


class PlanTests(SimpleTestCase):
    def test_weather_is_read_at_the_arrival_time(self):
        """A storm in hour 1 must only touch checkpoints reached in hour 1."""
        calm = {"wind": 5, "rain": 0, "snow": 0}
        storm = {"wind": 50, "rain": 0, "snow": 0}
        forecast = {h * 3600: storm if h == 1 else calm for h in range(60)}

        with patch.object(services, "get_routes", return_value=([straight_road()], True)), \
                patch.object(services, "get_forecasts",
                             side_effect=lambda places: ({p: forecast for p in places}, "test")):
            result = services.plan((40, -90), (40, -88), 60, 20_000, 25)

        risks = [c["risk"] for c in result["routes"][0]["checkpoints"]]
        self.assertEqual(risks, [Risk.LOW, Risk.LOW, Risk.SEVERE, Risk.SEVERE, Risk.LOW])
        self.assertEqual(result["routes"][0]["severe_miles"], 50)
        self.assertEqual(len(result["heatmap"]["layers"]["wind"]), 49)


class ApiTests(SimpleTestCase):
    def test_bad_input_gets_a_clear_message(self):
        response = self.client.post("/api/plan", {
            "origin": {"lat": 41, "lon": -87}, "destination": {"lat": 39, "lon": -104},
            "departure": "2020-01-01T08:00", "timezone": "America/Chicago",
            "load_lb": 1000, "interval_miles": 25,
        }, content_type="application/json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["detail"], "The departure time is in the past.")
