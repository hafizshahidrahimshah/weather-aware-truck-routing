"""Places a checkpoint every N miles, with the time the truck reaches it."""
from bisect import bisect_left


def position_at(route, mile):
    """Where the truck is, and how long it has driven, at a given mile."""
    i = bisect_left(route.miles, mile)
    if i == 0:
        return route.points[0], route.seconds[0]
    if i >= len(route.miles):
        return route.points[-1], route.seconds[-1]

    before, after = route.miles[i - 1], route.miles[i]
    share = (mile - before) / (after - before) if after > before else 0
    (lat1, lon1), (lat2, lon2) = route.points[i - 1], route.points[i]
    point = (lat1 + (lat2 - lat1) * share, lon1 + (lon2 - lon1) * share)
    seconds = route.seconds[i - 1] + (route.seconds[i] - route.seconds[i - 1]) * share
    return point, seconds


def build_checkpoints(route, interval_miles, departure_ts):
    total = route.total_miles
    miles = [0]
    mile = interval_miles
    while mile < total - 1:  # skip one that would sit on top of the destination
        miles.append(mile)
        mile += interval_miles
    miles.append(total)

    checkpoints = []
    for i, mile in enumerate(miles):
        # Each checkpoint speaks for the road halfway to its neighbours, so
        # the miles add up to exactly the length of the route.
        start = (miles[i - 1] + mile) / 2 if i > 0 else 0
        end = (mile + miles[i + 1]) / 2 if i < len(miles) - 1 else total
        point, seconds = position_at(route, mile)
        checkpoints.append({
            "point": point,
            "mile": mile,
            "eta": departure_ts + seconds,
            "miles_covered": end - start,
        })
    return checkpoints
