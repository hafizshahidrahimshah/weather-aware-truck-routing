from rest_framework.decorators import api_view, throttle_classes
from rest_framework.response import Response

from .routing import RoutingError
from .serializers import TripSerializer
from .services import plan
from .weather import WeatherError


@api_view(["GET"])
@throttle_classes([])
def health(request):
    return Response({"ok": True})


@api_view(["POST"])
def plan_trip(request):
    form = TripSerializer(data=request.data)
    if not form.is_valid():
        return Response({"detail": first_error(form.errors)}, status=400)

    trip = form.validated_data
    try:
        result = plan(trip["origin"], trip["destination"], trip["departure_ts"],
                      trip["load_lb"], trip["interval_miles"])
    except RoutingError as error:
        return Response({"detail": str(error)}, status=502)
    except WeatherError as error:
        return Response({"detail": str(error)}, status=502)
    return Response(result)


def first_error(errors):
    """Turn DRF's nested errors into one sentence for the form."""
    field, problem = next(iter(errors.items()))
    while isinstance(problem, dict):
        problem = next(iter(problem.values()))
    message = str(problem[0])
    if field == "non_field_errors":
        return message
    return f"{field.replace('_', ' ').capitalize()}: {message}"
