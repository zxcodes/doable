import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "./fixtures.css";
import { Fixture } from "./fixture";

// The product follows the system theme; the fixture pins one, as the mock does.
document.documentElement.className =
  new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light";

// Sidebar links need a router; the fixture has one route and never navigates.
const router = createRouter({
  routeTree: createRootRoute({ component: Fixture }),
  history: createMemoryHistory(),
});

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
