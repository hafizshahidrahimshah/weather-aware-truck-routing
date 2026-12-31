import { useCallback, useEffect, useRef, useState } from "react";
import ForecastBar from "./components/ForecastBar.jsx";
import MapView from "./components/MapView.jsx";
import RouteList from "./components/RouteList.jsx";
import TripForm from "./components/TripForm.jsx";
import { planTrip } from "./lib/api.js";

export default function App() {
  const [plan, setPlan] = useState(null);
  const [status, setStatus] = useState("idle"); // idle, loading, error
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [focus, setFocus] = useState(null); // checkpoint clicked in the list
  const [hour, setHour] = useState(0);
  const [layer, setLayer] = useState("risk");

  // On a phone the map is below the form, so bring the answer into view.
  const mapArea = useRef(null);
  useEffect(() => {
    if (plan) mapArea.current.scrollIntoView({ behavior: "smooth" });
  }, [plan]);

  async function handleSubmit(trip) {
    setStatus("loading");
    setError("");
    try {
      const result = await planTrip(trip);
      setPlan({ ...result, timezone: trip.origin.timezone });
      setSelectedId(result.recommended_id ?? result.routes[0].id);
      setFocus(null);
      setHour(0);
      setStatus("idle");
    } catch (problem) {
      setError(problem.message);
      setStatus("error");
    }
  }

  // useCallback keeps this the same function on every render. RouteList can
  // then skip redrawing while the slider moves.
  const selectRoute = useCallback((id) => {
    setSelectedId(id);
    setFocus(null);
  }, []);

  return (
    <div className="app">
      <div className="panel">
        <header className="trip">
          <h1>Weather-aware truck routing</h1>
          <TripForm loading={status === "loading"} onSubmit={handleSubmit} />
          <div aria-live="polite">
            {status === "loading" && (
              <p className="message">
                Finding truck routes and checking the forecast along them. A long trip can take
                up to a minute.
              </p>
            )}
            {status === "error" && <p className="message error">{error}</p>}
          </div>
        </header>
        {plan && (
          <RouteList plan={plan} selectedId={selectedId} onSelect={selectRoute} onFocus={setFocus} />
        )}
      </div>

      <main className="map-area" ref={mapArea}>
        <MapView
          plan={plan} selectedId={selectedId} onSelect={selectRoute}
          focus={focus} hour={hour} layer={layer}
        />
        {plan && (
          <ForecastBar plan={plan} hour={hour} onHour={setHour} layer={layer} onLayer={setLayer} />
        )}
      </main>
    </div>
  );
}
