import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// /svc/* proxies to the Python services, /agent/* to the ICM agent and /rag/* to the LangGraph RAG agent,
// so the browser only talks to one origin.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/svc/address": { target: "http://localhost:8001", rewrite: (p) => p.replace(/^\/svc\/address/, "") },
      "/svc/status": { target: "http://localhost:8002", rewrite: (p) => p.replace(/^\/svc\/status/, "") },
      "/svc/tracking": { target: "http://localhost:8003", rewrite: (p) => p.replace(/^\/svc\/tracking/, "") },
      "/svc/orders": { target: "http://localhost:8004", rewrite: (p) => p.replace(/^\/svc\/orders/, "") },
      "/agent": { target: "http://localhost:8787" },
      "/rag": { target: "http://localhost:8788" },
    },
  },
});
