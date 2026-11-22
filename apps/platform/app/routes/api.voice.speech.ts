import { createFileRoute } from "@tanstack/react-router";

import { speechResponse } from "../features/voice/speech.server";

export const Route = createFileRoute("/api/voice/speech")({
  server: {
    handlers: {
      POST: ({ request }) => speechResponse(request),
    },
  },
});
