import { Component, createElement, useState } from "react";
import MapViewWebGL from "./MapViewWebGL.jsx";
import MapViewLeaflet from "./MapViewLeaflet.jsx";

/** Detect WebGL before MapLibre is mounted. A failed GPU initialization is
 * also caught by a map-local error boundary, not the application's boundary. */
function supportsWebGL2() {
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2");
    if (!context) return false;
    context.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}

class MapBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error) {
    console.warn("Map renderer unavailable:", error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function MapUnavailable() {
  return createElement("div", {
    className: "map",
    role: "region",
    "aria-label": "Map unavailable",
    style: { display: "grid", placeItems: "center", padding: 24, textAlign: "center" },
  }, createElement("p", null,
    "The map could not be displayed. You can still compare routes and read weather checkpoints in the results panel."
  ));
}

export default function MapView(props) {
  const [useWebGL] = useState(() =>
    new URLSearchParams(window.location.search).get("map") !== "leaflet" &&
    supportsWebGL2()
  );
  const alternative = createElement(MapBoundary, {
    fallback: createElement(MapUnavailable),
  }, createElement(MapViewLeaflet, props));

  if (!useWebGL) return alternative;

  return createElement(MapBoundary, { fallback: alternative },
    createElement(MapViewWebGL, props)
  );
}
