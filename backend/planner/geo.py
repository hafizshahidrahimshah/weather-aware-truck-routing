"""Small geometry helpers. Points are always (lat, lon) in degrees."""
from math import asin, cos, radians, sin, sqrt

EARTH_RADIUS_MILES = 3958.8
MILES_PER_DEGREE = 69.0


def miles_between(a, b):
    """Straight-line distance over the earth's surface (haversine formula)."""
    lat1, lon1, lat2, lon2 = map(radians, (*a, *b))
    h = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_MILES * asin(sqrt(h))


def decode_polyline(text, precision=6):
    """Turn Valhalla's compressed route shape into a list of points.

    Each number is the change from the previous one, stored in 5-bit chunks.
    """
    points, lat, lon, i = [], 0, 0, 0
    while i < len(text):
        deltas = []
        for _ in range(2):
            shift = result = 0
            while True:
                chunk = ord(text[i]) - 63
                i += 1
                result |= (chunk & 0x1F) << shift
                shift += 5
                if chunk < 0x20:
                    break
            deltas.append(~(result >> 1) if result & 1 else result >> 1)
        lat += deltas[0]
        lon += deltas[1]
        points.append((lat / 10**precision, lon / 10**precision))
    return points


def point_beside_midpoint(a, b, offset_miles):
    """A point level with the middle of a-b, moved sideways by offset_miles."""
    mid_lat, mid_lon = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
    shrink = cos(radians(mid_lat))  # a degree of longitude gets shorter up north
    north = (b[0] - a[0]) * MILES_PER_DEGREE
    east = (b[1] - a[1]) * MILES_PER_DEGREE * shrink
    length = sqrt(north**2 + east**2) or 1
    return (
        mid_lat + (east / length) * offset_miles / MILES_PER_DEGREE,
        mid_lon - (north / length) * offset_miles / (MILES_PER_DEGREE * shrink),
    )
