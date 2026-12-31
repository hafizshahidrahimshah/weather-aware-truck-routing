/*
 * Draws the weather heatmap on a small canvas that MapLibre stretches over
 * the map. MapLibre's own heatmap layer shows how crowded points are, not
 * their values, so it would color a calm area red if it had many checkpoints.
 *
 * The slow part (which grid cells affect which pixel) is done once per trip.
 * Moving the slider only does additions and multiplications, so it stays fast.
 */
import { LAYERS, LEVELS } from "./risk.js";

const LONG_SIDE = 220;
const toRadians = Math.PI / 180;

// The map is drawn in Web Mercator, so rows must be evenly spaced in it too.
const mercatorY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * toRadians) / 2)) / toRadians;
const latitudeOf = (y) => (2 * Math.atan(Math.exp(y * toRadians)) - Math.PI / 2) / toRadians;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const COLORS = LEVELS.map((level) => rgb(level.color));
const OPACITY = [0.12, 0.6, 0.72, 0.78, 0.82]; // calm areas stay faint

export function createHeatmap({ cells, step, layers }) {
  const lats = cells.map((c) => c[0]);
  const lons = cells.map((c) => c[1]);
  const west = Math.min(...lons) - step;
  const east = Math.max(...lons) + step;
  const south = mercatorY(Math.min(...lats) - step);
  const north = mercatorY(Math.max(...lats) + step);

  const scale = LONG_SIDE / Math.max(east - west, north - south);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, Math.round((east - west) * scale));
  canvas.height = Math.max(2, Math.round((north - south) * scale));
  const context = canvas.getContext("2d");
  const image = context.createImageData(canvas.width, canvas.height);

  const pixels = findNeighbours(canvas, { west, east, south, north }, cells, step);

  /** hour can be a fraction: 5.5 is halfway between hours 5 and 6. */
  function draw(layerName, hour) {
    const hours = layers[layerName];
    const from = Math.floor(hour);
    const to = Math.min(from + 1, hours.length - 1);
    const now = hours[from];
    const next = hours[to];
    const blend = hour - from;

    // One value per cell, turned into a level from 0 (Low) to 4 (No Travel).
    const levels = now.map((value, i) => {
      if (value === null || next[i] === null) return null;
      return toLevel(value + (next[i] - value) * blend, LAYERS[layerName].starts);
    });

    image.data.fill(0);
    for (const { index, near, weights, fade } of pixels) {
      let total = 0;
      let sum = 0;
      for (let k = 0; k < near.length; k++) {
        const level = levels[near[k]];
        if (level === null) continue;
        sum += level * weights[k];
        total += weights[k];
      }
      if (total > 0) paint(image.data, index * 4, sum / total, fade);
    }
    context.putImageData(image, 0, 0);
  }

  return {
    canvas,
    draw,
    corners: [
      [west, latitudeOf(north)], [east, latitudeOf(north)],
      [east, latitudeOf(south)], [west, latitudeOf(south)],
    ],
  };
}

/** For each pixel: the cells close to it, and how much each one counts. */
function findNeighbours(canvas, { west, east, south, north }, cells, step) {
  const pixels = [];
  for (let row = 0; row < canvas.height; row++) {
    const lat = latitudeOf(north - ((row + 0.5) / canvas.height) * (north - south));
    for (let column = 0; column < canvas.width; column++) {
      const lon = west + ((column + 0.5) / canvas.width) * (east - west);
      const near = [];
      const weights = [];
      let total = 0;
      cells.forEach(([cellLat, cellLon], i) => {
        const distance = Math.hypot(cellLat - lat, cellLon - lon) / step;
        if (distance > 2.5) return;
        const weight = Math.exp(-1.4 * distance * distance);
        near.push(i);
        weights.push(weight);
        total += weight;
      });
      // Few cells nearby means the edge of the corridor, so fade out there.
      const fade = smooth((total - 0.35) / 0.9);
      if (fade > 0) pixels.push({ index: row * canvas.width + column, near, weights, fade });
    }
  }
  return pixels;
}

/** Goes from 0 to 1 gently, without a visible start or end. */
function smooth(x) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

function toLevel(value, starts) {
  for (let i = starts.length - 1; i >= 0; i--) {
    if (value >= starts[i]) {
      if (i === starts.length - 1) return i;
      return i + (value - starts[i]) / (starts[i + 1] - starts[i]);
    }
  }
  return 0;
}

function paint(data, offset, level, fade) {
  const low = Math.min(Math.floor(level), COLORS.length - 2);
  const blend = level - low;
  for (let c = 0; c < 3; c++) {
    data[offset + c] = COLORS[low][c] + (COLORS[low + 1][c] - COLORS[low][c]) * blend;
  }
  const opacity = OPACITY[low] + (OPACITY[low + 1] - OPACITY[low]) * blend;
  data[offset + 3] = 255 * opacity * fade;
}
