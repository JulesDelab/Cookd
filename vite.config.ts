import { defineConfig } from "vite";
export default defineConfig({
  // Project Pages for github.com/JulesDelab/Cookd (the path is case-sensitive).
  base: "/Cookd/",
  build: { target: "es2022" },
  server: { port: 5173, strictPort: true },
});
