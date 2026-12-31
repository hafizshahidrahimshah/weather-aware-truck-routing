import { memo } from "react";
import { levelOf } from "../lib/risk.js";
import { formatDuration, formatTime } from "../lib/time.js";

function RouteList({ plan, selectedId, onSelect, onFocus }) {
  const fastest = Math.min(...plan.routes.map((r) => r.duration_minutes));
  const selected = plan.routes.find((r) => r.id === selectedId);

  return (
    <section className="results" aria-label="Routes">
      <div className={plan.recommended_id ? "verdict" : "verdict stop"}>
        <h2>
          {plan.recommended_id ? `Take route ${plan.recommended_id}` : "No route recommended"}
        </h2>
        <p>{plan.reason}</p>
      </div>

      {plan.notices.map((notice) => <p className="message" key={notice}>{notice}</p>)}

      <div className="routes">
        {plan.routes.map((route) => (
          <button
            key={route.id} className="route" aria-pressed={route.id === selectedId}
            onClick={() => onSelect(route.id)}
          >
            <span className="route-head">
              <span className="route-id">{route.id}</span>
              <span className="route-name">{route.name}</span>
              <span className="route-time">{formatDuration(route.duration_minutes)}</span>
            </span>
            <RiskStrip route={route} />
            <span className="route-facts">
              <span>{Math.round(route.miles).toLocaleString()} mi</span>
              <span>
                {route.duration_minutes === fastest
                  ? "Fastest" : `${formatDuration(route.duration_minutes - fastest)} slower`}
              </span>
              <span>Average risk {route.average_risk ?? "unknown"}</span>
            </span>
            <span className="route-facts">{describeRisk(route)}</span>
          </button>
        ))}
      </div>

      <Checkpoints route={selected} timezone={plan.timezone} onFocus={onFocus} />
      <p className="note">
        Weather: {plan.weather_source}. Checkpoints within about {plan.forecast_square_miles} miles
        of each other can share a forecast. Times are driving time only, without rest stops.
      </p>
    </section>
  );
}

// The slider changes the page up to 60 times a second. memo skips this long
// list unless its own data changed.
export default memo(RouteList);

/** The whole trip as one bar, colored by the risk on each stretch of road. */
function RiskStrip({ route }) {
  const points = route.checkpoints;
  return (
    <span className="strip" aria-hidden="true">
      {points.map((point, i) => {
        const start = i > 0 ? (points[i - 1].mile + point.mile) / 2 : 0;
        const end = i < points.length - 1 ? (point.mile + points[i + 1].mile) / 2 : point.mile;
        return <i key={point.mile} style={{ flexGrow: end - start, background: levelOf(point.risk).color }} />;
      })}
    </span>
  );
}

function describeRisk(route) {
  const parts = [
    [route.no_travel_miles, "No Travel"],
    [route.severe_miles, "Severe"],
    [route.high_miles, "High"],
    [route.moderate_miles, "Moderate"],
    [route.unknown_miles, "Unknown"],
  ].filter(([miles]) => miles > 0);
  if (!parts.length) return "Low risk the whole way";
  return parts.map(([miles, name]) => `${Math.round(miles)} mi ${name}`).join(", ");
}

function Checkpoints({ route, timezone, onFocus }) {
  return (
    <details className="checkpoints" open>
      <summary>Route {route.id}: {route.checkpoints.length} checkpoints</summary>
      <table>
        <thead>
          <tr><th>Mile</th><th>Arrival</th><th>Wind</th><th>Rain</th><th>Snow</th><th>Risk</th></tr>
        </thead>
        <tbody>
          {route.checkpoints.map((point) => {
            const level = levelOf(point.risk);
            return (
              <tr key={point.mile} onClick={() => onFocus(point)}>
                <td>
                  <button onClick={() => onFocus(point)} aria-label={`Show mile ${point.mile} on the map`}>
                    {Math.round(point.mile)}
                  </button>
                </td>
                <td>{formatTime(point.eta, timezone).replace(/ [A-Z+\d-]+$/, "")}</td>
                <td>{point.wind === null ? "–" : Math.round(point.wind)}</td>
                <td>{point.rain?.toFixed(2) ?? "–"}</td>
                <td>{point.snow?.toFixed(1) ?? "–"}</td>
                <td><i className="dot" style={{ background: level.color }} />{level.name}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </details>
  );
}
