import { defineConfig } from "vite";
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
// The font goes inside the styles: an assistant's frame can't fetch it from anywhere.
export default defineConfig({ build: { assetsInlineLimit: 80_000 }, plugins: [tailwindcss(), reactRouter()], ssr: { external: ["@app-builder/core", "@app-builder/core/react", "@app-builder/core/ssr", "@app-builder/core/schema"] } });
