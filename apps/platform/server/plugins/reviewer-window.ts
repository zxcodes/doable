import { definePlugin } from "nitro";

import { reviewerMode } from "../../app/features/auth/reviewers.server";
import { stopClosedReviewerContainers } from "../../app/features/projects/sandbox-docker.server";
import { stopClosedReviewerTasks } from "../../app/features/projects/sandbox-fargate.server";

/** Enforce the window even when all browsers are closed or an agent is still working. */
export default definePlugin((nitro) => {
  let closed = false;
  let timer: ReturnType<typeof setTimeout>;
  async function sweep() {
    const mode = reviewerMode();
    if (!mode) {
      try {
        if (process.env.DOABLE_SANDBOX_DRIVER === "fargate") await stopClosedReviewerTasks();
        else await stopClosedReviewerContainers();
      } catch {
        console.error("Could not stop closed reviewer sandboxes; retrying in one minute");
      }
    }
    if (!closed)
      timer = setTimeout(
        sweep,
        mode ? Math.max(1, Math.min(60_000, Date.parse(mode.until) - Date.now())) : 60_000,
      ).unref();
  }
  void sweep();
  nitro.hooks.hook("close", () => {
    closed = true;
    clearTimeout(timer);
  });
});
