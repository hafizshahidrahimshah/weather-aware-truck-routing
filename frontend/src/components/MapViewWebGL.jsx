import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { useEffect, useRef, useState } from "react";
import { createHeatmap } from "../lib/heatmap.js";
import { LEVELS, UNKNOWN, levelOf } from "../lib/risk.js";
import { formatDuration, formatTime } from "../lib/time.js";

maplibregl.setWorkerUrl(workerUrl); // the map draws in a background thread

const MAP_STYLE = "https://tiles.openfreemap.org/styles/positron";
const CREDITS =
  '<a href="https://open-meteo.com/">Open-Meteo</a> | <a href="https://api.met.no/">MET Norway</a> | ' +
  '<a href="https://valhalla.openstreetmap.de/">Valhalla (FOSSGIS)</a>';
const USA = [[-125, 24.5], [-66.5, 49.5]];
const EMPTY = { type: "FeatureCollection", features: [] };

const RISK_COLOR = [
  "match", ["get", "risk"],
  ...LEVELS.flatMap((level, i) => [i, level.color]),
  UNKNOWN.color,
];

export default function MapView({ plan, selectedId, onSelect, focus, hour, layer }) {
  const container = useRef(null);
  const map = useRef(null);
  const heatmap = useRef(null);
  const popup = useRef(null);
  const truck = useRef(null);
  const labels = useRef([]); // one per route, plus Start and End
  const [ready, setReady] = useState(false);

  // Map events are attached once, so they read the newest props from here.
  const latest = useRef({});
  latest.current = { plan, onSelect };

  useEffect(() => {
    const instance = new maplibregl.Map({
      container: container.current, style: MAP_STYLE, bounds: USA,
      fitBoundsOptions: { padding: 20 }, attributionControl: { compact: true, customAttribution: CREDITS },
      dragRotate: false,
    });
    map.current = instance;
    instance.touchZoomRotate.disableRotation();
    instance.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    popup.current = new maplibregl.Popup({ offset: 10, maxWidth: "260px" });

    const dot = document.createElement("div");
    dot.className = "truck";
    dot.title = "Where the truck is at this time";
    truck.current = new maplibregl.Marker({ element: dot });

    instance.on("load", () => {
      addRouteLayers(instance);
      instance.on("click", "checkpoints", (event) => {
        const { route, index } = event.features[0].properties;
        latest.current.onSelect(route);
        showPopup(instance, popup.current, latest.current.plan, route, index);
      });
      instance.on("click", "routes-hit", (event) => {
        const onCheckpoint = instance.queryRenderedFeatures(event.point, { layers: ["checkpoints"] });
        if (!onCheckpoint.length) latest.current.onSelect(event.features[0].properties.route);
      });
      for (const id of ["checkpoints", "routes-hit"]) {
        instance.on("mouseenter", id, () => (instance.getCanvas().style.cursor = "pointer"));
        instance.on("mouseleave", id, () => (instance.getCanvas().style.cursor = ""));
      }
      setReady(true);
    });
    return () => instance.remove();
  }, []);

  // A new trip: replace the lines, the checkpoints and the heatmap.
  useEffect(() => {
    if (!ready || !plan) return;
    popup.current.remove();
    map.current.getSource("routes").setData(routeFeatures(plan));
    map.current.getSource("checkpoints").setData(checkpointFeatures(plan));
    heatmap.current = createHeatmap(plan.heatmap);
    replaceHeatmapLayer(map.current, heatmap.current);

    labels.current.forEach(({ marker }) => marker.remove());
    labels.current = [
      ...endLabels(plan),
      ...plan.routes.map((route) => routeLabel(plan, route, () => latest.current.onSelect(route.id))),
    ];
    labels.current.forEach(({ marker }) => marker.addTo(map.current));

    const bounds = new maplibregl.LngLatBounds();
    plan.routes.forEach((route) => route.path.forEach((point) => bounds.extend(point)));
    map.current.fitBounds(bounds, { padding: 50, duration: 800 });
  }, [ready, plan]);

  // A different route is selected: only its styling changes.
  useEffect(() => {
    if (!ready || !plan) return;
    const isSelected = ["==", ["get", "route"], selectedId];
    map.current.setFilter("route-selected", isSelected);
    map.current.setFilter("route-casing", isSelected);
    map.current.setPaintProperty("route-selected", "line-gradient",
      riskGradient(plan.routes.find((r) => r.id === selectedId)));
    map.current.setPaintProperty("checkpoints", "circle-radius", ["case", isSelected, 6, 3.5]);
    labels.current.forEach(({ marker, routeId }) => {
      if (routeId) marker.getElement().setAttribute("aria-pressed", routeId === selectedId);
    });
  }, [ready, plan, selectedId]);

  // The slider moved: redraw the small canvas and hand it to the map once.
  useEffect(() => {
    if (!ready || !plan) return;
    heatmap.current.draw(layer, hour);
    const source = map.current.getSource("heatmap");
    source.play();
    source.pause();
    map.current.triggerRepaint();
  }, [ready, plan, layer, hour]);

  useEffect(() => {
    if (!ready || !plan) return;
    const route = plan.routes.find((r) => r.id === selectedId);
    truck.current.setLngLat(truckPosition(route, plan.departure + hour * 3600)).addTo(map.current);
  }, [ready, plan, selectedId, hour]);

  useEffect(() => {
    if (!ready || !focus) return;
    map.current.easeTo({ center: [focus.lon, focus.lat], zoom: Math.max(map.current.getZoom(), 7) });
    const route = plan.routes.find((r) => r.id === selectedId);
    showPopup(map.current, popup.current, plan, selectedId, route.checkpoints.indexOf(focus));
  }, [ready, focus]);

  return <div className="map" ref={container} role="region" aria-label="Map of the routes" />;
}

function addRouteLayers(map) {
  map.addSource("routes", { type: "geojson", data: EMPTY, lineMetrics: true });
  map.addSource("checkpoints", { type: "geojson", data: EMPTY });
  const line = { type: "line", source: "routes", layout: { "line-cap": "round", "line-join": "round" } };
  const none = ["==", ["get", "route"], ""];

  map.addLayer({ ...line, id: "routes", paint: { "line-color": "#5f7186", "line-width": 3.5 } });
  map.addLayer({ ...line, id: "route-casing", filter: none, paint: { "line-color": "#14273d", "line-width": 9 } });
  map.addLayer({ ...line, id: "route-selected", filter: none, paint: { "line-width": 5 } });
  // An invisible wide line, so routes are easy to tap.
  map.addLayer({ ...line, id: "routes-hit", paint: { "line-width": 18, "line-opacity": 0 } });
  map.addLayer({
    id: "checkpoints", type: "circle", source: "checkpoints",
    paint: {
      "circle-color": RISK_COLOR, "circle-radius": 3.5,
      "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.5,
    },
  });
}

function replaceHeatmapLayer(map, { canvas, corners }) {
  if (map.getLayer("heatmap")) map.removeLayer("heatmap");
  if (map.getSource("heatmap")) map.removeSource("heatmap");
  map.addSource("heatmap", { type: "canvas", canvas, coordinates: corners, animate: false });
  map.addLayer({
    id: "heatmap", type: "raster", source: "heatmap", paint: { "raster-fade-duration": 0 },
  }, "routes");
}

function endLabels(plan) {
  const { path } = plan.routes[0];
  return [["Start", path[0]], ["End", path.at(-1)]].map(([text, position]) => {
    const element = document.createElement("div");
    element.className = "end-label";
    element.textContent = text;
    return { marker: new maplibregl.Marker({ element, anchor: "top", offset: [0, 12] }).setLngLat(position) };
  });
}

/** A button on the map with the route's letter, time and average risk. */
function routeLabel(plan, route, onClick) {
  const element = document.createElement("button");
  element.className = "route-label";
  const letter = document.createElement("strong");
  letter.textContent = route.id;
  const best = route.id === plan.recommended_id ? ", recommended" : "";
  const summary = document.createElement("span"); // hidden on phones
  summary.textContent = `${formatDuration(route.duration_minutes)}${best}`;
  element.append(letter, summary);
  element.title = `${route.name}, average risk ${route.average_risk ?? "unknown"}`;
  element.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
  const others = plan.routes.filter((r) => r !== route);
  const marker = new maplibregl.Marker({ element, anchor: "bottom", offset: [0, -10] });
  return { marker: marker.setLngLat(loneliestPoint(route, others)), routeId: route.id };
}

/** Routes often share roads, so label each one where it is far from the others. */
function loneliestPoint(route, others) {
  const sample = (path) => path.filter((_, i) => i % Math.ceil(path.length / 60) === 0);
  const rest = others.flatMap((other) => sample(other.path));
  let best = route.path[Math.floor(route.path.length / 2)];
  let bestGap = 0;
  for (const [lon, lat] of rest.length ? sample(route.path) : []) {
    const gap = Math.min(...rest.map(([x, y]) => Math.hypot(x - lon, y - lat)));
    if (gap > bestGap) {
      bestGap = gap;
      best = [lon, lat];
    }
  }
  return best;
}

function routeFeatures(plan) {
  return {
    type: "FeatureCollection",
    features: plan.routes.map((route) => ({
      type: "Feature",
      properties: { route: route.id },
      geometry: { type: "LineString", coordinates: route.path },
    })),
  };
}

function checkpointFeatures(plan) {
  return {
    type: "FeatureCollection",
    features: plan.routes.flatMap((route) => route.checkpoints.map((point, index) => ({
      type: "Feature",
      properties: { route: route.id, index, risk: point.risk ?? -1 },
      geometry: { type: "Point", coordinates: [point.lon, point.lat] },
    }))),
  };
}

/** Colors one line in steps. The color changes halfway between checkpoints. */
function riskGradient(route) {
  const points = route.checkpoints;
  const stops = ["step", ["line-progress"], levelOf(points[0].risk).color];
  for (let i = 1; i < points.length; i++) {
    const halfway = (points[i - 1].mile + points[i].mile) / 2 / points.at(-1).mile;
    stops.push(halfway, levelOf(points[i].risk).color);
  }
  return stops;
}

/** Between two checkpoints the truck is placed by how much time has passed. */
function truckPosition(route, time) {
  const points = route.checkpoints;
  const next = points.findIndex((point) => point.eta >= time);
  if (next === 0) return [points[0].lon, points[0].lat];
  if (next === -1) return [points.at(-1).lon, points.at(-1).lat];

  const a = points[next - 1];
  const b = points[next];
  const share = (time - a.eta) / (b.eta - a.eta);
  const mile = a.mile + (b.mile - a.mile) * share;
  // Use the drawn line, so the marker stays on the road.
  const i = Math.round((mile / points.at(-1).mile) * (route.path.length - 1));
  return route.path[i];
}

function showPopup(map, popup, plan, routeId, index) {
  const point = plan.routes.find((r) => r.id === routeId).checkpoints[index];
  const level = levelOf(point.risk);
  const card = document.createElement("div");
  const add = (tag, text) => card.appendChild(Object.assign(document.createElement(tag), { textContent: text }));

  add("strong", level.name).style.color = level.color;
  add("p", `Route ${routeId}, mile ${Math.round(point.mile)}`);
  add("p", `Arrive ${formatTime(point.eta, plan.timezone)}`);
  if (point.risk === null) add("p", "No forecast for this time yet.");
  else add("p", `Wind ${point.wind} mph, rain ${point.rain} in/hr, snow ${point.snow} in/hr`);

  popup.setLngLat([point.lon, point.lat]).setDOMContent(card).addTo(map);
}
