from datetime import timedelta
from zoneinfo import ZoneInfo

from django.utils import timezone
from rest_framework import serializers

MAX_DAYS_AHEAD = 7


class PlaceSerializer(serializers.Serializer):
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lon = serializers.FloatField(min_value=-180, max_value=180)

    def validate(self, data):
        return data["lat"], data["lon"]


class TripSerializer(serializers.Serializer):
    origin = PlaceSerializer()
    destination = PlaceSerializer()
    # The driver types local time at the origin, so the time zone comes along.
    departure = serializers.RegexField(r"^\d{4}-\d\d-\d\dT\d\d:\d\d$")
    timezone = serializers.CharField(max_length=64)
    load_lb = serializers.FloatField(min_value=0, max_value=80_000)
    interval_miles = serializers.ChoiceField(choices=[10, 25, 50])

    def validate(self, data):
        try:
            zone = ZoneInfo(data["timezone"])
            local = timezone.datetime.fromisoformat(data["departure"])
        except (ValueError, OSError, KeyError):
            raise serializers.ValidationError("The departure time is not valid.")

        departure = local.replace(tzinfo=zone)
        now = timezone.now()
        if departure < now - timedelta(hours=1):
            raise serializers.ValidationError("The departure time is in the past.")
        if departure > now + timedelta(days=MAX_DAYS_AHEAD):
            raise serializers.ValidationError(
                f"Choose a departure within {MAX_DAYS_AHEAD} days, while the forecast is useful.")
        if data["origin"] == data["destination"]:
            raise serializers.ValidationError("Choose two different places.")
        data["departure_ts"] = departure.timestamp()
        return data
