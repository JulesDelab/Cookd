import { defineConfig } from "vite";
export default defineConfig({
  base: "/",
  appType: "mpa",
  build: { target: "es2022" },
  server: {
    port: 5173,
    strictPort: true,
    proxy: { "/api": { target: "http://127.0.0.1:4217" } },
  },
});
