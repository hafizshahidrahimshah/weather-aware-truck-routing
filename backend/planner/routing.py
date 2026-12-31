"""Gets up to three truck routes.

Valhalla is the main service because it has a real truck mode. If it is down,
OSRM is used instead. OSRM only knows cars, so its times are stretched.

The free Valhalla server refuses a request that covers more than 1,500 km, so
longer trips are asked for in stages and joined together.
"""
import logging
import re
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from math import ceil

import requests
from django.conf import settings
from django.core.cache import cache

from .checkpoints import position_at
from .geo import decode_polyline, miles_between, point_beside_midpoint

log = logging.getLogger(__name__)
http = requests.Session()  # keeps connections open, so later requests are faster

VALHALLA_URL = "https://valhalla1.openstreetmap.de/route"
OSRM_URL = "https://router.project-osrm.org/route/v1/driving"

ROUTES_WANTED = 3
CACHE_SECONDS = 30 * 60
EMPTY_TRUCK_LB = 35_000
MAX_GROSS_LB = 80_000
LB_PER_METRIC_TON = 2204.62
CAR_TO_TRUCK_TIME = 1.15

# How far to push a detour sideways, as a share of the trip's length.
DETOUR_OFFSETS = (0.12, -0.12, 0.22, -0.22, 0.35, -0.35)
MAX_DETOUR_TIME = 1.6

MAX_REQUEST_MILES = 925  # in a straight line, just under 1,500 km (932 miles)
STAGE_MILES = 800        # by road

SECONDS_BETWEEN_REQUESTS = 1  # the rule of the free servers
_turn = threading.Lock()
_last_request = 0.0


class RoutingError(Exception):
    """The message is shown to the user."""


@dataclass
class Route:
    points: list   # (lat, lon)
    miles: list    # miles driven when reaching each point
    seconds: list  # seconds driven when reaching each point
    road_miles: Counter = field(default_factory=Counter)  # miles on each road
    name: str = ""

    @property
    def total_miles(self):
        return self.miles[-1]

    @property
    def total_seconds(self):
        return self.seconds[-1]


def build_route(pieces):
    """Join road pieces of (points, seconds, road name) into one Route.

    The API gives a time for each piece of road, not for each point, so the
    time is shared out inside a piece by distance. Slow city streets and fast
    interstates are separate pieces, which keeps arrival times realistic.
    """
    points, miles, seconds = [], [], []
    road_miles = Counter()
    mile = clock = 0.0

    for piece_points, piece_seconds, road in pieces:
        if not points:
            points, miles, seconds = [piece_points[0]], [0.0], [0.0]
        gaps = [miles_between(a, b) for a, b in zip(piece_points, piece_points[1:])]
        length = sum(gaps)
        if length == 0:
            clock += piece_seconds
            seconds[-1] = clock
            continue
        for point, gap in zip(piece_points[1:], gaps):
            mile += gap
            clock += piece_seconds * gap / length
            points.append(point)
            miles.append(mile)
            seconds.append(clock)
        road_miles[short_name(road)] += length

    if len(points) < 2:
        raise RoutingError("The start and destination are the same place.")
    return Route(points, miles, seconds, road_miles)


def short_name(road):
    """'I 76 West' and 'I 76 East' are the same road."""
    return re.sub(r" (North|South|East|West)$", "", road)


def name_routes(routes):
    """Name each route after its longest roads, such as 'I 80 and I 76'."""
    for route in routes:
        enough = 0.1 * route.total_miles
        roads = [r for r, miles in route.road_miles.most_common() if r and miles >= enough]
        route.name = " and ".join(roads[:2]) or "Local roads"

    # Two routes can share their longest roads. Then the second name becomes
    # the road that sets this route apart from the others.
    names = Counter(route.name for route in routes)
    for route in routes:
        if names[route.name] == 1:
            continue
        others = [r for r in routes if r is not route]

        def extra_miles(road):
            return route.road_miles[road] - max(r.road_miles[road] for r in others)

        main = route.name.split(" and ")[0]
        numbered = [r for r in route.road_miles if re.search(r"\d", r) and r != main]
        special = max(numbered, key=extra_miles, default=None)
        if special and extra_miles(special) >= 0.05 * route.total_miles:
            route.name = f"{main} and {special}"


def get_routes(origin, destination, load_lb):
    """Return (routes, uses_truck_mode)."""
    key = f"routes:{origin}:{destination}:{load_lb}".replace(" ", "")
    answer = cache.get(key)
    if answer is None:
        routes, truck_mode = choose_service(origin, destination, load_lb)
        name_routes(routes)
        answer = routes, truck_mode
        cache.set(key, answer, CACHE_SECONDS)
    return answer


def choose_service(origin, destination, load_lb):
    try:
        far = miles_between(origin, destination) > MAX_REQUEST_MILES
        ask = ask_in_stages if far else ask_valhalla
        return find_three(ask, origin, destination, load_lb), True
    except requests.RequestException as error:
        log.warning("Valhalla failed, trying OSRM: %s", error)
    try:
        return find_three(ask_osrm, origin, destination, load_lb), False
    except requests.RequestException as error:
        log.warning("OSRM failed too: %s", error)
        raise RoutingError("The routing services are not responding. Try again in a minute.")


def find_three(ask, origin, destination, load_lb):
    """Up to three clearly different routes, fastest first."""
    routes = []

    def keep_if_new(candidate):
        if len(routes) < ROUTES_WANTED and not any(nearly_same(candidate, r) for r in routes):
            routes.append(candidate)

    for route in ask(origin, destination, load_lb):
        keep_if_new(route)

    # Routing services often return fewer alternatives than requested. Fill the
    # gap by asking for a route that passes a point beside the direct line.
    trip_miles = miles_between(origin, destination)
    for offset in DETOUR_OFFSETS:
        if len(routes) == ROUTES_WANTED:
            break
        via = point_beside_midpoint(origin, destination, offset * trip_miles)
        try:
            detour = ask(origin, destination, load_lb, via)[0]
        except (RoutingError, requests.RequestException):
            continue
        fastest = min(r.total_seconds for r in routes)
        if detour.total_seconds <= fastest * MAX_DETOUR_TIME:
            keep_if_new(detour)
    return sorted(routes, key=lambda r: r.total_seconds)


def nearly_same(a, b, near_miles=2, limit=0.85):
    """True when most of route a runs along route b."""
    # Measured in miles, because straight highways have very few shape points.
    sample_a = [position_at(a, a.total_miles * i / 60)[0] for i in range(61)]
    steps = ceil(b.total_miles / near_miles)
    sample_b = [position_at(b, b.total_miles * i / steps)[0] for i in range(steps + 1)]
    close = sum(
        any(miles_between(p, q) < near_miles for q in sample_b) for p in sample_a
    )
    return close / len(sample_a) > limit


def ask_in_stages(origin, destination, load_lb, via=None):
    """For long trips. OSRM has no distance limit, so it picks the corridors.
    Valhalla then finds the truck route along each one, stage by stage."""
    routes = []
    for corridor in ask_osrm(origin, destination, load_lb, via):
        try:
            routes.append(drive_through(pick_stops(corridor), load_lb))
        except RoutingError:
            continue
    if not routes:
        raise RoutingError("No truck route was found between these two places.")
    return routes


def pick_stops(corridor):
    """Points that cut a route into equal stages of up to STAGE_MILES."""
    stages = ceil(corridor.total_miles / STAGE_MILES)
    stops = [corridor.points[0]]
    for i in range(1, stages):
        stops.append(position_at(corridor, corridor.total_miles * i / stages)[0])
    return stops + [corridor.points[-1]]


def drive_through(stops, load_lb):
    """One truck route that visits every stop, with one request per stage."""
    # Only the real start and destination may be on a small street.
    places = [place(stop, big_road=0 < i < len(stops) - 1) for i, stop in enumerate(stops)]

    # The requests start a second apart, but we don't wait for each answer.
    with ThreadPoolExecutor() as pool:
        trips = list(pool.map(lambda pair: request_valhalla(*pair, load_lb)[0],
                              zip(places, places[1:])))
    return build_route([piece for trip in trips for piece in valhalla_pieces(trip)])


def place(point, big_road=False):
    location = {"lat": point[0], "lon": point[1]}
    if big_road:
        location["search_filter"] = {"min_road_class": "trunk"}
    return location


def ask_valhalla(origin, destination, load_lb, via=None):
    if via:
        return [drive_through([origin, via, destination], load_lb)]
    trips = request_valhalla(place(origin), place(destination), load_lb, ROUTES_WANTED - 1)
    return [build_route(valhalla_pieces(trip)) for trip in trips]


def wait_for_turn():
    """Keep our requests at least a second apart, even with several users."""
    global _last_request
    with _turn:
        time.sleep(max(0, _last_request + SECONDS_BETWEEN_REQUESTS - time.monotonic()))
        _last_request = time.monotonic()


def request_valhalla(start, end, load_lb, alternates=0):
    gross_lb = min(load_lb + EMPTY_TRUCK_LB, MAX_GROSS_LB)
    body = {
        "locations": [start, end],
        "costing": "truck",
        "costing_options": {"truck": {"weight": round(gross_lb / LB_PER_METRIC_TON, 2)}},
        "units": "miles",
        "alternates": alternates,
    }
    wait_for_turn()
    response = http.post(VALHALLA_URL, json=body, timeout=40,
                         headers={"User-Agent": settings.USER_AGENT})
    log.info("Valhalla answered in %.1f s", response.elapsed.total_seconds())
    if response.status_code == 400:
        raise RoutingError("No truck route was found between these two places.")
    response.raise_for_status()

    data = response.json()
    return [data["trip"]] + [alt["trip"] for alt in data.get("alternates", [])]


def valhalla_pieces(trip):
    for leg in trip["legs"]:
        shape = decode_polyline(leg["shape"])
        for step in leg["maneuvers"]:
            points = shape[step["begin_shape_index"]: step["end_shape_index"] + 1]
            yield points, step["time"], step.get("street_names", [""])[0]


def ask_osrm(origin, destination, load_lb, via=None):
    stops = [origin, via, destination] if via else [origin, destination]
    path = ";".join(f"{lon:.5f},{lat:.5f}" for lat, lon in stops)
    params = {"steps": "true", "geometries": "geojson", "overview": "false"}
    if not via:
        params["alternatives"] = ROUTES_WANTED - 1

    wait_for_turn()
    response = http.get(f"{OSRM_URL}/{path}", params=params, timeout=40,
                        headers={"User-Agent": settings.USER_AGENT})
    log.info("OSRM answered in %.1f s", response.elapsed.total_seconds())
    if response.status_code == 400:
        raise RoutingError("No route was found between these two places.")
    response.raise_for_status()
    return [build_route(osrm_pieces(r)) for r in response.json()["routes"]]


def osrm_pieces(route):
    for leg in route["legs"]:
        for step in leg["steps"]:
            points = [(lat, lon) for lon, lat in step["geometry"]["coordinates"]]
            road = (step.get("ref") or step.get("name") or "").split(";")[0]
            yield points, step["duration"] * CAR_TO_TRUCK_TIME, road
