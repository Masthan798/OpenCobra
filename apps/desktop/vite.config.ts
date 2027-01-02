import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Vite config for the OpenCobra desktop webview frontend.
 *
 * Dev proxy forwards core-runtime REST routes to the local
 * @opencobra/server instance (default http://localhost:8787).
 */
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/health": "http://localhost:8787",
      "/sessions": "http://localhost:8787",
      "/events": {
        target: "ws://localhost:8787",
        ws: true,
      },
    },
  },
  build: {
    outDir: "dist",
    target: "es2022",
  },
});
