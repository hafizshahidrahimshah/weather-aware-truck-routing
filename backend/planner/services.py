"""Puts the pieces together: routes, checkpoints, weather, risk, answer."""
import logging
import time

from .checkpoints import build_checkpoints
from .geo import MILES_PER_DEGREE
from .heatmap import build_heatmap, corridor_cells
from .risk import recommend, summarize, weather_risk
from .routing import ROUTES_WANTED, get_routes
from .weather import get_forecasts, weather_at

log = logging.getLogger(__name__)

# Checkpoints inside the same small square share one forecast. Weather models
# work in squares a few miles wide, so nearby points match anyway.
FORECAST_SQUARES = (0.05, 0.1, 0.15, 0.2, 0.25, 0.35, 0.5)
MAX_CHECKPOINT_LOOKUPS = 300


def plan(origin, destination, departure_ts, load_lb, interval_miles):
    started = time.monotonic()
    routes, truck_mode = get_routes(origin, destination, load_lb)
    routed = time.monotonic()
    checkpoints = [build_checkpoints(r, interval_miles, departure_ts) for r in routes]

    square = choose_square(checkpoints)
    cells, step = corridor_cells(routes)
    places = [snap(p["point"], square) for group in checkpoints for p in group]
    forecasts, source = get_forecasts(places + cells)
    log.info("Routes took %.1f s, weather took %.1f s", routed - started, time.monotonic() - routed)

    results = []
    for i, (route, group) in enumerate(zip(routes, checkpoints)):
        for point in group:
            forecast = forecasts[snap(point["point"], square)]
            point["weather"] = weather_at(forecast, point["eta"])
            point["risk"] = weather_risk(point["weather"], load_lb)
        results.append({
            "id": "ABC"[i],
            "name": route.name,
            "miles": round(route.total_miles, 1),
            "duration_minutes": round(route.total_seconds / 60),
            "arrival": round(departure_ts + route.total_seconds),
            **summarize(group),
            "path": thin_path(route),
            "checkpoints": [present(p) for p in group],
        })

    best, reason = recommend(results)
    return {
        "routes": results,
        "recommended_id": best and best["id"],
        "reason": reason,
        "departure": round(departure_ts),
        "weather_source": source,
        "forecast_square_miles": round(square * MILES_PER_DEGREE),
        "notices": build_notices(results, truck_mode),
        "heatmap": build_heatmap(cells, step, forecasts, departure_ts, load_lb),
    }


def snap(point, square):
    """Move a point to the centre of its forecast square."""
    return tuple(round(round(value / square) * square, 3) for value in point)


def choose_square(checkpoint_groups):
    """The smallest square that keeps the number of lookups reasonable."""
    points = [p["point"] for group in checkpoint_groups for p in group]
    for square in FORECAST_SQUARES:
        if len({snap(p, square) for p in points}) <= MAX_CHECKPOINT_LOOKUPS:
            break
    return square


def thin_path(route):
    """Drop points the eye can't see, so the browser gets a lighter line."""
    gap = max(0.05, route.total_miles / 4000)
    path, last = [], None
    for (lat, lon), mile in zip(route.points, route.miles):
        if last is None or mile - last >= gap:
            path.append([round(lon, 5), round(lat, 5)])
            last = mile
    lat, lon = route.points[-1]
    path.append([round(lon, 5), round(lat, 5)])
    return path


def present(point):
    weather = point["weather"]
    return {
        "lat": round(point["point"][0], 5),
        "lon": round(point["point"][1], 5),
        "mile": round(point["mile"], 1),
        "eta": round(point["eta"]),
        "risk": point["risk"],
        "wind": weather and round(weather["wind"], 1),
        "rain": weather and round(weather["rain"], 3),
        "snow": weather and round(weather["snow"], 2),
    }


def build_notices(results, truck_mode):
    notices = []
    if not truck_mode:
        notices.append("Truck routing is unavailable, so these are car routes with slower "
                       "times. Check low bridges and weight limits yourself.")
    if len(results) < ROUTES_WANTED:
        found = "1 distinct route was" if len(results) == 1 else f"{len(results)} distinct routes were"
        notices.append(f"Only {found} found for this trip.")
    if any(r["unknown_miles"] for r in results):
        notices.append("Some checkpoints are beyond the forecast. They are marked Unknown "
                       "and left out of the average.")
    return notices
