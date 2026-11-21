import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/stream-check")({
  server: {
    handlers: {
      GET: () => {
        const encoder = new TextEncoder();
        const started = performance.now();
        let timer: ReturnType<typeof setInterval> | undefined;
        let sequence = 0;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            function send() {
              sequence += 1;
              const elapsedMs = Math.round(performance.now() - started);
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify({ sequence, elapsedMs })}\n\n`),
              );
              if (sequence === 5) {
                clearInterval(timer);
                controller.close();
              }
            }

            send();
            timer = setInterval(send, 1000);
          },
          cancel() {
            clearInterval(timer);
          },
        });

        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-store, no-transform",
          },
        });
      },
    },
  },
});
