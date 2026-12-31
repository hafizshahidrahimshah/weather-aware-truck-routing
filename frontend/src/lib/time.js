// Every time in the app is shown in the time zone of the trip's origin.
export function formatTime(seconds, timeZone) {
  return new Date(seconds * 1000).toLocaleString("en-US", {
    timeZone, weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
}

export function formatDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** The next full hour in a time zone, as "2026-12-29T08:00" for a date input. */
export function nextHourIn(timeZone, daysAhead = 0) {
  const date = new Date(Date.now() + 3600_000 + daysAhead * 86400_000);
  const day = date.toLocaleDateString("en-CA", { timeZone }); // en-CA gives YYYY-MM-DD
  const hour = date.toLocaleTimeString("en-GB", { timeZone, hour: "2-digit" });
  return `${day}T${hour.slice(0, 2)}:00`;
}
