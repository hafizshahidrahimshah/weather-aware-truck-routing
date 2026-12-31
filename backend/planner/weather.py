"""Hourly wind, rain and snow for many places at once.

Open-Meteo is asked first: one request covers 100 places. It limits calls per
IP address, and cloud hosts share addresses, so MET Norway is the backup.

Both are converted to the same shape:
    {hour_start_timestamp: {"wind": mph, "rain": in/hr, "snow": in/hr}}
"""
import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

import requests
from django.conf import settings
from django.core.cache import cache

log = logging.getLogger(__name__)

OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
MET_NORWAY_URL = "https://api.met.no/weatherapi/locationforecast/2.0/compact"

HOUR = 3600
FORECAST_DAYS = 10
PLACES_PER_REQUEST = 100
CACHE_SECONDS = 30 * 60
SKIP_SECONDS = 10 * 60

MPH_PER_METER_PER_SECOND = 2.23694
MM_PER_INCH = 25.4
SNOW_DEPTH_PER_WATER = 7  # 1 mm of water makes about 7 mm of snow


class WeatherError(Exception):
    """The message is shown to the user."""


def get_forecasts(places):
    """Return ({place: forecast}, source name). Places are (lat, lon) tuples."""
    places = list(dict.fromkeys(places))

    if not cache.get("skip-open-meteo"):
        try:
            return load(places, "Open-Meteo", fetch_open_meteo), "Open-Meteo"
        except (requests.RequestException, KeyError, ValueError) as error:
            log.warning("Open-Meteo failed, trying MET Norway: %s", error)
            cache.set("skip-open-meteo", True, SKIP_SECONDS)
    try:
        return load(places, "MET Norway", fetch_met_norway), "MET Norway"
    except (requests.RequestException, KeyError, ValueError) as error:
        log.warning("MET Norway failed too: %s", error)
        raise WeatherError("The weather services are not responding. Try again in a minute.")


def load(places, source, fetch):
    """Use cached forecasts and fetch only the missing ones."""
    keys = {place: f"{source}:{place[0]:.3f}:{place[1]:.3f}".replace(" ", "-") for place in places}
    cached = cache.get_many(keys.values())
    found = {p: cached[k] for p, k in keys.items() if k in cached}
    missing = [p for p in places if p not in found]
    if missing:
        fresh = fetch(missing)
        cache.set_many({keys[p]: f for p, f in fresh.items()}, CACHE_SECONDS)
        found.update(fresh)
    return found


def weather_at(forecast, timestamp):
    """The weather during the hour that contains this moment, or None."""
    return forecast.get(int(timestamp // HOUR) * HOUR)


def fetch_open_meteo(places):
    batches = [places[i:i + PLACES_PER_REQUEST] for i in range(0, len(places), PLACES_PER_REQUEST)]
    result = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        for forecasts in pool.map(fetch_open_meteo_batch, batches):
            result.update(forecasts)
    return result


def fetch_open_meteo_batch(places):
    response = requests.get(OPEN_METEO_URL, timeout=20, params={
        "latitude": ",".join(f"{lat:.3f}" for lat, _ in places),
        "longitude": ",".join(f"{lon:.3f}" for _, lon in places),
        "hourly": "wind_speed_10m,rain,showers,snowfall",
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "timeformat": "unixtime",
        "forecast_days": FORECAST_DAYS,
    })
    response.raise_for_status()
    data = response.json()
    # A single place comes back as an object, not a list.
    if isinstance(data, dict):
        data = [data]
    return {place: parse_open_meteo(item["hourly"]) for place, item in zip(places, data, strict=True)}


def parse_open_meteo(hourly):
    """Wind is a reading at the hour. Rain and snow are totals for the hour
    BEFORE it, so the hour starting at 14:00 needs the 15:00 totals."""
    forecast = {}
    times = hourly["time"]
    for i in range(len(times) - 1):
        wind = hourly["wind_speed_10m"][i], hourly["wind_speed_10m"][i + 1]
        rain = hourly["rain"][i + 1], hourly["showers"][i + 1]
        snow = hourly["snowfall"][i + 1]
        if None in (*wind, *rain, snow):
            continue
        # Take the windier end of the hour, to stay on the safe side.
        forecast[times[i]] = {"wind": max(wind), "rain": sum(rain), "snow": snow}
    return forecast


def fetch_met_norway(places):
    # One request per place. Eight at a time stays under their limit of 20/s.
    with ThreadPoolExecutor(max_workers=8) as pool:
        return dict(zip(places, pool.map(fetch_met_norway_place, places)))


def fetch_met_norway_place(place):
    response = requests.get(
        MET_NORWAY_URL, timeout=20,
        params={"lat": f"{place[0]:.3f}", "lon": f"{place[1]:.3f}"},
        headers={"User-Agent": settings.USER_AGENT},
    )
    response.raise_for_status()
    return parse_met_norway(response.json()["properties"]["timeseries"])


def parse_met_norway(timeseries):
    """Hourly for about 60 hours, then in blocks of 6 hours."""
    forecast = {}
    for entry in timeseries:
        data = entry["data"]
        if "next_1_hours" in data:
            period, hours = data["next_1_hours"], 1
        elif "next_6_hours" in data:
            period, hours = data["next_6_hours"], 6
        else:
            continue
        start = int(datetime.fromisoformat(entry["time"]).timestamp())
        water = period["details"]["precipitation_amount"] / hours / MM_PER_INCH
        is_snow = "snow" in period["summary"]["symbol_code"]
        weather = {
            "wind": data["instant"]["details"]["wind_speed"] * MPH_PER_METER_PER_SECOND,
            "rain": 0.0 if is_snow else water,
            "snow": water * SNOW_DEPTH_PER_WATER if is_snow else 0.0,
        }
        for h in range(hours):
            forecast.setdefault(start + h * HOUR, weather)
    return forecast
