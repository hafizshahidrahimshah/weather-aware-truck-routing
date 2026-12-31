"""A grid of weather values around the routes, for hours 0 to 48."""
from math import ceil, cos, floor, radians

from .geo import MILES_PER_DEGREE, miles_between
from .risk import weather_risk
from .weather import HOUR, weather_at

HOURS = 49  # 0 to 48, counting both ends
MAX_CELLS = 160
MIN_CORRIDOR_MILES = 25
STEPS = (0.1, 0.15, 0.2, 0.25, 0.35, 0.5, 0.75, 1.0, 1.5, 2.0)


def corridor_cells(routes):
    """Grid points near any route. Longer trips get a coarser grid, which
    keeps the number of weather lookups about the same for every trip."""
    samples = []
    for route in routes:
        samples += route.points[:: max(1, len(route.points) // 150)] + [route.points[-1]]

    for step in STEPS:
        cells = cells_near(samples, step)
        if len(cells) <= MAX_CELLS:
            break
    return sorted(cells), step


def cells_near(samples, step):
    width = max(MIN_CORRIDOR_MILES, step * MILES_PER_DEGREE * 0.75)
    cells = set()
    for lat, lon in samples:
        lat_reach = width / MILES_PER_DEGREE
        lon_reach = lat_reach / cos(radians(lat))
        for i in range(ceil((lat - lat_reach) / step), floor((lat + lat_reach) / step) + 1):
            for j in range(ceil((lon - lon_reach) / step), floor((lon + lon_reach) / step) + 1):
                cell = (round(i * step, 4), round(j * step, 4))
                if cell not in cells and miles_between(cell, (lat, lon)) <= width:
                    cells.add(cell)
    return cells


def build_heatmap(cells, step, forecasts, departure_ts, load_lb):
    """Values are stored as layers[name][hour][cell], ready for the slider."""
    layers = {"risk": [], "wind": [], "rain": [], "snow": []}
    for hour in range(HOURS):
        weather = [weather_at(forecasts[c], departure_ts + hour * HOUR) for c in cells]
        layers["risk"].append([weather_risk(w, load_lb) for w in weather])
        for name, digits in (("wind", 1), ("rain", 3), ("snow", 2)):
            layers[name].append([w and round(w[name], digits) for w in weather])
    return {"cells": cells, "step": step, "layers": layers}
