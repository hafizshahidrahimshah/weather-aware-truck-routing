import { useState } from "react";
import { nextHourIn } from "../lib/time.js";
import PlaceInput from "./PlaceInput.jsx";

const EXAMPLE = {
  origin: {
    label: "Chicago, Illinois", lat: 41.85003, lon: -87.65005, timezone: "America/Chicago",
  },
  destination: {
    label: "Denver, Colorado", lat: 39.73915, lon: -104.9847, timezone: "America/Denver",
  },
};
const DEFAULT_ZONE = "America/Chicago";

export default function TripForm({ loading, onSubmit }) {
  const [origin, setOrigin] = useState(null);
  const [destination, setDestination] = useState(null);
  const [pickedTime, setPickedTime] = useState(null); // null until the user changes it
  const [load, setLoad] = useState("40000");
  const [interval, setInterval] = useState(25);
  const [problem, setProblem] = useState("");

  const zone = origin?.timezone ?? DEFAULT_ZONE;
  const departure = pickedTime ?? nextHourIn(zone);

  function handleSubmit(event) {
    event.preventDefault();
    if (!origin || !destination) {
      setProblem("Pick both cities from the suggestions.");
      return;
    }
    setProblem("");
    onSubmit({ origin, destination, departure, load: Number(load), interval });
  }

  function useExample() {
    setOrigin(EXAMPLE.origin);
    setDestination(EXAMPLE.destination);
    setProblem("");
  }

  return (
    <form onSubmit={handleSubmit}>
      <PlaceInput label="Origin" value={origin} onChange={setOrigin} />
      <PlaceInput label="Destination" value={destination} onChange={setDestination} />
      <div className="field">
        <label htmlFor="departure">Departure, local time at the origin</label>
        <input
          id="departure" type="datetime-local" required
          min={nextHourIn(zone, 0)} max={nextHourIn(zone, 6)}
          value={departure} onChange={(event) => setPickedTime(event.target.value)}
        />
      </div>
      <div className="row">
        <div className="field">
          <label htmlFor="load">Load weight (lb)</label>
          <input
            id="load" type="number" min="0" max="80000" step="any" required
            value={load} onChange={(event) => setLoad(event.target.value)}
          />
        </div>
        <fieldset className="field">
          <legend>Check weather every</legend>
          <div className="choices">
            {[10, 25, 50].map((miles) => (
              <label key={miles}>
                <input
                  type="radio" name="interval" checked={interval === miles}
                  onChange={() => setInterval(miles)}
                />
                <span>{miles} mi</span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      {problem && <p className="message error" role="alert">{problem}</p>}
      <div className="row actions">
        <button className="primary" disabled={loading}>
          {loading ? "Comparing routes…" : "Compare routes"}
        </button>
        <button type="button" className="quiet" onClick={useExample}>
          Fill in an example
        </button>
      </div>
    </form>
  );
}
