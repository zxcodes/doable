import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact, { reactCompilerPreset } from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  server: { port: 3001, strictPort: true },
  plugins: [
    tailwindcss(),
    tanstackStart({
      srcDirectory: "app",
      router: {
        codeSplittingOptions: {
          // Pending skeletons stay in each route's critical chunk: a split skeleton cannot
          // render until its own chunk arrives, so the click sits on the old page instead of
          // showing the destination at once. Page, error and not-found components stay split.
          defaultBehavior: [["component"], ["errorComponent"], ["notFoundComponent"]],
        },
      },
    }),
    nitro({
      plugins: ["./server/plugins/reviewer-window"],
      serveStatic: true,
      awsLambda: { streaming: true },
    }),
    viteReact(),
    babel({ presets: [reactCompilerPreset()] }),
  ],
});
