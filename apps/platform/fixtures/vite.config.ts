import tailwindcss from "@tailwindcss/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Visual-proof harness only: `bun run fixtures`. It is not part of the product build.
export default defineConfig({
  root: import.meta.dirname,
  resolve: { tsconfigPaths: true },
  server: { port: 3011, strictPort: true },
  plugins: [tailwindcss(), viteReact()],
});
