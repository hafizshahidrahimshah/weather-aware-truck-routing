const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search";
const COUNTRIES = ["US", "CA", "MX"];

/** Find cities by name. "Denver, Colorado" also works. */
export async function searchPlaces(text, signal) {
  const [name, region = ""] = text.split(",").map((part) => part.trim());
  const params = new URLSearchParams({ name, count: 30, language: "en" });
  const response = await fetch(`${GEOCODING_URL}?${params}`, { signal });
  if (!response.ok) throw new Error("Place search is not responding. Try again.");

  const { results = [] } = await response.json();
  const places = results.filter((p) => COUNTRIES.includes(p.country_code));
  const inRegion = places.filter((p) =>
    (p.admin1 ?? "").toLowerCase().startsWith(region.toLowerCase()));

  const options = (inRegion.length ? inRegion : places).map((p) => ({
    id: p.id,
    label: [p.name, p.admin1].filter(Boolean).join(", "),
    country: p.country,
    lat: p.latitude,
    lon: p.longitude,
    timezone: p.timezone,
  }));
  // The biggest place comes first, so keep only the first of each name.
  return options.filter((p, i) => options.findIndex((q) => q.label === p.label) === i).slice(0, 6);
}

const LONGEST_WAIT = 100_000; // milliseconds

export async function planTrip(trip) {
  let response;
  try {
    response = await fetch("/api/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(LONGEST_WAIT),
      body: JSON.stringify({
        origin: { lat: trip.origin.lat, lon: trip.origin.lon },
        destination: { lat: trip.destination.lat, lon: trip.destination.lon },
        departure: trip.departure,
        timezone: trip.origin.timezone,
        load_lb: trip.load,
        interval_miles: trip.interval,
      }),
    });
  } catch (error) {
    if (error.name === "TimeoutError") {
      throw new Error("The free routing services are slow right now. Try again in a minute.");
    }
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(data?.detail ?? "The server had a problem. Try again in a minute.");
  }
  return data;
}
