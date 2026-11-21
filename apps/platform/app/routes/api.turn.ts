import { createHash, timingSafeEqual } from "node:crypto";

import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { invokeRuntime } from "../features/turns/runtime.server";

const Prompt = z.object({ prompt: z.string().trim().min(1).max(2000) }).strict();

export const Route = createFileRoute("/api/turn")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const arn = process.env.DOABLE_SPIKE_RUNTIME_ARN;
        const session = process.env.DOABLE_SPIKE_SESSION_ID;
        const gate = process.env.DOABLE_OPERATOR_KEY_SHA256;
        if (!arn || !session || !gate || !/^[0-9a-f]{64}$/u.test(gate)) {
          return new Response("Not found", { status: 404 });
        }

        const presented = createHash("sha256")
          .update(request.headers.get("x-doable-operator") ?? "")
          .digest();
        if (!timingSafeEqual(presented, Buffer.from(gate, "hex"))) {
          return new Response("Operator key required", { status: 403 });
        }

        const payload = Prompt.safeParse(await request.json().catch(() => null));
        if (!payload.success)
          return new Response("Describe a change in 1–2000 characters", { status: 400 });

        try {
          return new Response(await invokeRuntime(arn, session, JSON.stringify(payload.data)), {
            headers: {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-store, no-transform",
            },
          });
        } catch {
          return new Response("The runtime could not start this turn", { status: 502 });
        }
      },
    },
  },
});
