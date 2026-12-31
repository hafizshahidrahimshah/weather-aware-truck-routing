"""The risk rules from the brief, and how routes are ranked."""
from enum import IntEnum


class Risk(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4


def wind_risk(mph, load_lb):
    if mph >= 55:
        return Risk.NO_TRAVEL
    if mph >= 45:
        return Risk.NO_TRAVEL if load_lb > 30_000 else Risk.SEVERE
    if mph >= 35:
        return Risk.SEVERE if load_lb > 40_000 else Risk.HIGH
    if mph >= 25:
        return Risk.MODERATE
    return Risk.LOW


def rain_risk(inches_per_hour):
    # The brief's bands touch (0.25 is in two of them), so a shared edge takes
    # the riskier level. No Travel is different: it says "more than 1.00".
    if inches_per_hour > 1.00:
        return Risk.NO_TRAVEL
    if inches_per_hour >= 0.50:
        return Risk.SEVERE
    if inches_per_hour >= 0.25:
        return Risk.HIGH
    if inches_per_hour >= 0.10:
        return Risk.MODERATE
    return Risk.LOW


def snow_risk(inches_per_hour):
    if inches_per_hour > 3.0:
        return Risk.NO_TRAVEL
    if inches_per_hour >= 2.0:
        return Risk.SEVERE
    if inches_per_hour >= 1.0:
        return Risk.HIGH
    if inches_per_hour >= 0.5:
        return Risk.MODERATE
    return Risk.LOW


def weather_risk(weather, load_lb):
    """The worst of the three conditions, or None when there is no forecast."""
    if weather is None:
        return None
    return max(
        wind_risk(weather["wind"], load_lb),
        rain_risk(weather["rain"]),
        snow_risk(weather["snow"]),
    )


def summarize(checkpoints):
    """Miles at each level, plus the average risk weighted by miles."""
    miles = {level: 0.0 for level in Risk}
    unknown = 0.0
    for point in checkpoints:
        if point["risk"] is None:
            unknown += point["miles_covered"]
        else:
            miles[point["risk"]] += point["miles_covered"]

    known = sum(miles.values())
    average = sum(level * m for level, m in miles.items()) / known if known else None
    return {
        "low_miles": round(miles[Risk.LOW], 1),
        "moderate_miles": round(miles[Risk.MODERATE], 1),
        "high_miles": round(miles[Risk.HIGH], 1),
        "severe_miles": round(miles[Risk.SEVERE], 1),
        "no_travel_miles": round(miles[Risk.NO_TRAVEL], 1),
        "unknown_miles": round(unknown, 1),
        "average_risk": None if average is None else round(average, 2),
    }


def ranking_key(route):
    """Python compares tuples left to right, which is the brief's order."""
    return (
        route["severe_miles"],
        route["high_miles"],
        route["average_risk"],
        route["duration_minutes"],
    )


def recommend(routes):
    """Return (best route or None, one sentence explaining why)."""
    known = [r for r in routes if r["average_risk"] is not None]
    if not known:
        return None, "There is no forecast for this trip yet, so no route can be recommended."

    safe = [r for r in known if r["no_travel_miles"] == 0]
    if not safe:
        return None, "Every route has No Travel conditions. Delay the trip and check again."

    best = min(safe, key=ranking_key)
    return best, explain(best, routes)


def explain(best, routes):
    """Say why the driver should not simply take the fastest route."""
    if len(routes) == 1:
        return "It is the only route available."

    fastest = min(routes, key=lambda r: r["duration_minutes"])
    saved = best["duration_minutes"] - fastest["duration_minutes"]
    if saved == 0:
        return "It is the fastest route, and it ranks first on weather risk."

    hours, minutes = divmod(saved, 60)
    saved = f"{hours} h {minutes} min" if hours else f"{minutes} min"
    start = f"Route {fastest['id']} is {saved} faster, but"
    if fastest["average_risk"] is None:
        return f"{start} it has no forecast."
    for name, label in (("no_travel_miles", "No Travel"),
                        ("severe_miles", "Severe"),
                        ("high_miles", "High")):
        if fastest[name] != best[name]:
            return f"{start} has {fastest[name]:g} {label} miles, against {best[name]:g} on this one."
    return (f"{start} has a higher average risk: "
            f"{fastest['average_risk']:g} against {best['average_risk']:g}.")
