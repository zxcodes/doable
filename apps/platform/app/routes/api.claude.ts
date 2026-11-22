import { createFileRoute } from "@tanstack/react-router";

import { claudeConnectionResponse } from "../features/connections/claude-route.server";

export const Route = createFileRoute("/api/claude")({
  server: {
    handlers: {
      GET: ({ request }) => claudeConnectionResponse(request),
      POST: ({ request }) => claudeConnectionResponse(request),
    },
  },
});
