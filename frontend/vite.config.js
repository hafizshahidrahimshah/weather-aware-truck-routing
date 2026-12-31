import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  build: { chunkSizeWarningLimit: 1500 }, // MapLibre alone is about 1 MB
  server: { proxy: { "/api": "http://localhost:8000" } },
});
