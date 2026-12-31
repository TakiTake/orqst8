import { defineConfig } from "vite";
export default defineConfig({ root: "apps/dashboard", define: { ORQ_UI_PREVIEW: "false" }, build: { outDir: "../../dist", emptyOutDir: true } });
