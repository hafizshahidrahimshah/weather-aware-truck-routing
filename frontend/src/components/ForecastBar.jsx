import { useEffect, useState } from "react";
import { LAYERS, LEVELS } from "../lib/risk.js";
import { formatTime } from "../lib/time.js";

const LAST_HOUR = 48;
const HOURS_PER_SECOND = 6;

export default function ForecastBar({ plan, hour, onHour, layer, onLayer }) {
  const [playing, setPlaying] = useState(false);
  const { unit, starts } = LAYERS[layer];

  useEffect(() => setPlaying(false), [plan]);

  useEffect(() => {
    if (!playing) return;
    let frame;
    let last = null;
    let current = hour >= LAST_HOUR ? 0 : hour;

    function tick(now) {
      // Start timing at the first frame. Its timestamp can be earlier than the
      // click, which would otherwise move the slider below hour 0.
      last ??= now;
      current = Math.min(LAST_HOUR, current + ((now - last) / 1000) * HOURS_PER_SECOND);
      last = now;
      onHour(current);
      if (current >= LAST_HOUR) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // Only start and stop matter here. The loop keeps its own time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  return (
    <section className="forecast" aria-label="Forecast">
      <div className="forecast-top">
        <p className="forecast-time">
          <strong>{formatTime(plan.departure + hour * 3600, plan.timezone)}</strong>
          <span>{hour < 0.5 ? "At departure" : `${Math.round(hour)} h after departure`}</span>
        </p>
        <div className="choices" role="group" aria-label="Heatmap shows">
          {Object.entries(LAYERS).map(([key, { label }]) => (
            <label key={key}>
              <input type="radio" name="layer" checked={layer === key} onChange={() => onLayer(key)} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="slider">
        <button className="play" onClick={() => setPlaying(!playing)}>
          {playing ? "Pause" : "Play"}
        </button>
        <div>
          <input
            type="range" min="0" max={LAST_HOUR} step="0.25" value={hour}
            aria-label="Hours after departure"
            onChange={(event) => {
              setPlaying(false);
              onHour(Number(event.target.value));
            }}
          />
          <div className="ticks" aria-hidden="true">
            {[0, 12, 24, 36, 48].map((h) => <span key={h}>{h} h</span>)}
          </div>
        </div>
      </div>

      <ul className="legend">
        {LEVELS.map((level, i) => (
          <li key={level.name}>
            <i style={{ background: level.color }} />
            {level.name}
            {layer !== "risk" && (
              <span>{i === 0 ? `under ${starts[1]}` : `${starts[i]}+`}{i === 4 ? ` ${unit}` : ""}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
