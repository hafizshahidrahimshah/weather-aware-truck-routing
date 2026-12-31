import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { createElement, useEffect, useRef, useState } from "react";
import { createHeatmap } from "../lib/heatmap.js";
import { levelOf } from "../lib/risk.js";
import { formatDuration, formatTime } from "../lib/time.js";

const USA = [[24.5, -125], [49.5, -66.5]];
const baseStyle = { color: "#5f7186", weight: 4 };
const latLng = ([lon, lat]) => L.latLng(lat, lon);
const pointLatLng = (point) => L.latLng(point.lat, point.lon);
const color = (risk) => levelOf(risk ?? null).color;

function popupContent(plan, routeId, point) {
  const card = document.createElement("div");
  const level = levelOf(point.risk ?? null);
  const add = (tag, text) => {
    const item = document.createElement(tag);
    item.textContent = text;
    card.appendChild(item);
    return item;
  };
  add("strong", level.name).style.color = level.color;
  add("p", "Route " + routeId + ", mile " + Math.round(point.mile));
  add("p", "Arrive " + formatTime(point.eta, plan.timezone));
  if (point.risk == null) add("p", "No forecast for this time yet.");
  else add("p", "Wind " + point.wind + " mph, rain " + point.rain + " in/hr, snow " + point.snow + " in/hr");
  return card;
}

function openCheckpoint(map, plan, routeId, point) {
  L.popup({ maxWidth: 260, offset: [0, -8] })
    .setLatLng(pointLatLng(point))
    .setContent(popupContent(plan, routeId, point))
    .openOn(map);
}

// Put the original heatmap's 2D canvas over the geographic bounds. No WebGL
// or image encoding is needed when the forecast slider moves.
const WeatherCanvas = L.Layer.extend({
  initialize(heatmap) {
    this.canvas = heatmap.canvas;
    this.bounds = L.latLngBounds(latLng(heatmap.corners[0]), latLng(heatmap.corners[2]));
  },
  onAdd(map) {
    this.map = map;
    this.canvas.style.position = "absolute";
    this.canvas.style.pointerEvents = "none";
    map.getPane("weather").appendChild(this.canvas);
    map.on("zoom move viewreset resize", this.reset, this);
    this.reset();
  },
  onRemove(map) {
    map.off("zoom move viewreset resize", this.reset, this);
    this.canvas.remove();
    this.map = null;
  },
  reset() {
    if (!this.map) return;
    const nw = this.map.latLngToLayerPoint(this.bounds.getNorthWest());
    const se = this.map.latLngToLayerPoint(this.bounds.getSouthEast());
    const size = se.subtract(nw);
    L.DomUtil.setPosition(this.canvas, nw);
    this.canvas.style.width = size.x + "px";
    this.canvas.style.height = size.y + "px";
  },
});

// Cut the selected line at the midpoint between neighboring checkpoints,
// retaining the original risk rule while rendering ordinary SVG polylines.
function riskSegments(route) {
  const path = route.path.map(latLng);
  if (path.length < 2) return [];
  const projected = path.map((point) => L.CRS.EPSG3857.project(point));
  const distances = [0];
  for (let i = 1; i < path.length; i++) {
    distances.push(distances[i - 1] + projected[i - 1].distanceTo(projected[i]));
  }
  const total = distances.at(-1);
  const points = route.checkpoints;
  const lastMile = points.at(-1)?.mile ?? 0;
  if (!total || !lastMile || !points.length) {
    return [{ coordinates: path, color: color(points[0]?.risk) }];
  }

  function at(distance) {
    let lo = 1, hi = distances.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (distances[mid] < distance) lo = mid + 1;
      else hi = mid;
    }
    const span = distances[lo] - distances[lo - 1];
    const fraction = span ? (distance - distances[lo - 1]) / span : 0;
    const a = projected[lo - 1], b = projected[lo];
    return L.CRS.EPSG3857.unproject(L.point(
      a.x + (b.x - a.x) * fraction, a.y + (b.y - a.y) * fraction
    ));
  }

  let cursor = 1;
  const result = [];
  for (let i = 0; i < points.length; i++) {
    const start = i ? (points[i - 1].mile + points[i].mile) / 2 : 0;
    const end = i < points.length - 1 ? (points[i].mile + points[i + 1].mile) / 2 : lastMile;
    const from = Math.max(0, Math.min(total, total * start / lastMile));
    const to = Math.max(from, Math.min(total, total * end / lastMile));
    if (from === to) continue;
    const coordinates = [at(from)];
    while (cursor < distances.length && distances[cursor] <= from) cursor++;
    while (cursor < distances.length && distances[cursor] < to) {
      coordinates.push(path[cursor++]);
    }
    coordinates.push(at(to));
    result.push({ coordinates, color: color(points[i].risk) });
  }
  return result;
}

function truckPosition(route, time) {
  const points = route.checkpoints;
  const next = points.findIndex((point) => point.eta >= time);
  if (next === 0) return pointLatLng(points[0]);
  if (next === -1) return pointLatLng(points.at(-1));
  const a = points[next - 1], b = points[next];
  const share = b.eta === a.eta ? 0 : (time - a.eta) / (b.eta - a.eta);
  const mile = a.mile + (b.mile - a.mile) * share;
  const lastMile = points.at(-1).mile;
  const i = lastMile ? Math.round(mile / lastMile * (route.path.length - 1)) : 0;
  return latLng(route.path[Math.max(0, Math.min(route.path.length - 1, i))]);
}

function loneliestPoint(route, others) {
  const sample = (path) => path.filter((_, i) => i % Math.max(1, Math.ceil(path.length / 60)) === 0);
  const rest = others.flatMap((other) => sample(other.path));
  let best = route.path[Math.floor(route.path.length / 2)], bestGap = 0;
  for (const [lon, lat] of rest.length ? sample(route.path) : []) {
    const gap = Math.min(...rest.map(([x, y]) => Math.hypot(x - lon, y - lat)));
    if (gap > bestGap) {
      bestGap = gap;
      best = [lon, lat];
    }
  }
  return latLng(best);
}

function elementIcon(element, options = {}) {
  return L.divIcon({ html: element, className: "", ...options });
}

function addLabel(group, position, element, iconOptions) {
  return L.marker(position, {
    icon: elementIcon(element, iconOptions),
    keyboard: false,
    interactive: element.tagName === "BUTTON",
  }).addTo(group);
}

export default function MapViewLeaflet({ plan, selectedId, onSelect, focus, hour, layer }) {
  const container = useRef(null);
  const state = useRef(null);
  const latest = useRef({ plan, onSelect });
  latest.current = { plan, onSelect };
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const map = L.map(container.current, {
      zoomControl: false, zoomAnimation: false, attributionControl: true,
    }).fitBounds(USA, { padding: [20, 20] });

    try {
      L.control.zoom({ position: "topright" }).addTo(map);
      map.attributionControl.setPrefix("Leaflet");
      map.attributionControl.addAttribution(
        '<a href="https://open-meteo.com/">Open-Meteo</a> | <a href="https://api.met.no/">MET Norway</a> | ' +
        '<a href="https://valhalla.openstreetmap.de/">Valhalla (FOSSGIS)</a>'
      );
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);
      map.createPane("weather").style.zIndex = 350;
      map.getPane("weather").style.pointerEvents = "none";
      const dot = document.createElement("div");
      dot.className = "truck";
      dot.title = "Where the truck is at this time";

      state.current = {
        map,
        lines: L.layerGroup().addTo(map),
        checkpoints: L.layerGroup().addTo(map),
        labels: L.layerGroup().addTo(map),
        buttons: [],
        segments: {},
        truck: L.marker([0, 0], {
          icon: elementIcon(dot, { iconSize: [20, 20], iconAnchor: [10, 10] }),
          interactive: false, keyboard: false, zIndexOffset: 1000,
        }),
        weather: null, heatmap: null,
      };
      setReady(true);
    } catch (error) {
      map.remove();
      throw error;
    }
    let observer;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
      observer.observe(container.current);
    }
    return () => {
      observer?.disconnect();
      map.remove();
      state.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready || !plan) return;
    const s = state.current;
    s.map.closePopup();
    s.labels.clearLayers();
    s.buttons = [];
    s.segments = Object.fromEntries(plan.routes.map((route) => [route.id, riskSegments(route)]));

    if (s.weather) s.map.removeLayer(s.weather);
    s.heatmap = createHeatmap(plan.heatmap);
    s.weather = new WeatherCanvas(s.heatmap).addTo(s.map);

    const firstPath = plan.routes[0].path;
    for (const [name, position] of [["Start", firstPath[0]], ["End", firstPath.at(-1)]]) {
      const element = document.createElement("div");
      element.className = "end-label";
      element.textContent = name;
      addLabel(s.labels, latLng(position), element, { iconSize: [42, 23], iconAnchor: [21, -12] });
    }
    for (const route of plan.routes) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "route-label";
      const letter = document.createElement("strong");
      letter.textContent = route.id;
      const summary = document.createElement("span");
      summary.textContent = formatDuration(route.duration_minutes) +
        (route.id === plan.recommended_id ? ", recommended" : "");
      button.append(letter, summary);
      button.title = route.name + ", average risk " + (route.average_risk ?? "unknown");
      L.DomEvent.disableClickPropagation(button);
      button.addEventListener("click", () => latest.current.onSelect(route.id));
      addLabel(s.labels, loneliestPoint(route, plan.routes.filter((r) => r !== route)), button,
        { iconSize: null, iconAnchor: [0, 36] });
      s.buttons.push({ button, id: route.id });
    }

    const bounds = L.latLngBounds(plan.routes.flatMap((route) => route.path.map(latLng)));
    if (bounds.isValid()) s.map.fitBounds(bounds, { padding: [50, 50] });
  }, [ready, plan]);

  useEffect(() => {
    if (!ready || !plan) return;
    const s = state.current;
    const select = (id) => latest.current.onSelect(id);
    s.lines.clearLayers();
    s.checkpoints.clearLayers();

    // Base paths first; the selected route casing and risk colors go above.
    for (const route of plan.routes) {
      const coords = route.path.map(latLng);
      L.polyline(coords, baseStyle).addTo(s.lines).on("click", () => select(route.id));
    }
    const selected = plan.routes.find((r) => r.id === selectedId);
    if (selected) {
      L.polyline(selected.path.map(latLng), { color: "#14273d", weight: 9 })
        .addTo(s.lines).on("click", () => select(selected.id));
      for (const segment of s.segments[selected.id] ?? []) {
        L.polyline(segment.coordinates, { color: segment.color, weight: 5 })
          .addTo(s.lines).on("click", () => select(selected.id));
      }
    }
    // Wide transparent paths make routes easier to select on touchscreens.
    for (const route of plan.routes) {
      L.polyline(route.path.map(latLng), { weight: 18, opacity: 0 })
        .addTo(s.lines).on("click", () => select(route.id));
    }
    for (const route of plan.routes) {
      for (const point of route.checkpoints) {
        L.circleMarker(pointLatLng(point), {
          radius: route.id === selectedId ? 6 : 3.5,
          color: "#fff", weight: 1.5, fillColor: color(point.risk), fillOpacity: 1,
        }).addTo(s.checkpoints).on("click", () => {
          select(route.id);
          openCheckpoint(s.map, latest.current.plan, route.id, point);
        });
      }
    }
    for (const { button, id } of s.buttons) {
      button.setAttribute("aria-pressed", String(id === selectedId));
    }
  }, [ready, plan, selectedId]);

  useEffect(() => {
    if (!ready || !plan) return;
    state.current.heatmap?.draw(layer, hour);
  }, [ready, plan, layer, hour]);

  useEffect(() => {
    if (!ready || !plan) return;
    const s = state.current;
    const route = plan.routes.find((r) => r.id === selectedId);
    if (!route?.checkpoints.length || !route.path.length) return;
    s.truck.setLatLng(truckPosition(route, plan.departure + hour * 3600));
    if (!s.map.hasLayer(s.truck)) s.truck.addTo(s.map);
  }, [ready, plan, selectedId, hour]);

  useEffect(() => {
    if (!ready || !plan || !focus) return;
    const s = state.current;
    s.map.setView(pointLatLng(focus), Math.max(s.map.getZoom(), 7));
    openCheckpoint(s.map, plan, selectedId, focus);
  }, [ready, plan, focus, selectedId]);

  return createElement("div", {
    className: "map", ref: container, role: "region",
    "aria-label": "Map of the routes",
    style: { isolation: "isolate", zIndex: 0 },
  });
}
