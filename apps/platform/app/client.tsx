import { StartClient } from "@tanstack/react-start/client";
import { StrictMode, startTransition } from "react";
import { hydrateRoot } from "react-dom/client";

const preloadRecoveryKey = "doable:preload-recovery";
const preloadRecoveryWindowMs = 10_000;

function startClient() {
  // A deploy replaces the hashed chunks this page was built with; reload once to pick up the
  // new build instead of failing the navigation. A second failure inside the window is real.
  window.addEventListener("vite:preloadError", (event) => {
    const lastRecoveryAt = Number.parseInt(sessionStorage.getItem(preloadRecoveryKey) ?? "", 10);
    if (Number.isFinite(lastRecoveryAt) && Date.now() - lastRecoveryAt < preloadRecoveryWindowMs) {
      return;
    }

    event.preventDefault();
    sessionStorage.setItem(preloadRecoveryKey, String(Date.now()));
    window.location.reload();
  });

  window.setTimeout(() => sessionStorage.removeItem(preloadRecoveryKey), preloadRecoveryWindowMs);

  startTransition(() => {
    hydrateRoot(
      document,
      <StrictMode>
        <StartClient />
      </StrictMode>,
    );
  });
}

startClient();
