import { createFileRoute } from "@tanstack/react-router";

import { codexConnectionResponse } from "../features/connections/codex-route.server";

export const Route = createFileRoute("/api/codex")({
  server: {
    handlers: {
      GET: ({ request }) => codexConnectionResponse(request),
      POST: ({ request }) => codexConnectionResponse(request),
    },
  },
});
