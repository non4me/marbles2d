import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The admin reuses @marbles-race/core as TS source (like the player), so Vite
// transpiles it on the fly. The backend admin API runs on :4318; override with
// VITE_API_BASE for a deployed backend.
export default defineConfig({
  plugins: [react()],
  server: { port: 4319 },
  worker: { format: "es" },
});
