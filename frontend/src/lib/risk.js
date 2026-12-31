// Position in this list matches the number the server sends (0 = Low).
export const LEVELS = [
  { name: "Low", color: "#2f8f6b" },
  { name: "Moderate", color: "#e2b21b" },
  { name: "High", color: "#ea7317" },
  { name: "Severe", color: "#c9252d" },
  { name: "No Travel", color: "#5b1a78" },
];

export const UNKNOWN = { name: "Unknown", color: "#8492a3" };

export const levelOf = (risk) => (risk === null ? UNKNOWN : LEVELS[risk]);

// The value where each level starts, for the heatmap colors and the legend.
export const LAYERS = {
  risk: { label: "Risk", unit: "", starts: [0, 1, 2, 3, 4] },
  wind: { label: "Wind", unit: "mph", starts: [0, 25, 35, 45, 55] },
  rain: { label: "Rain", unit: "in/hr", starts: [0, 0.1, 0.25, 0.5, 1] },
  snow: { label: "Snow", unit: "in/hr", starts: [0, 0.5, 1, 2, 3] },
};
