import { useSyncExternalStore } from "react";

/** What the connection glyph says, or null while the browser and the event stream are up. */
export function connectionState({
  online,
  streamLost,
}: {
  online: boolean;
  /** The event stream has been down past its grace; opening or a brief drop stays quiet. */
  streamLost: boolean;
}) {
  if (!online)
    return {
      label: "You’re offline",
      sentence: "Your draft stays here. Send when connected.",
      offline: true,
    };
  if (streamLost)
    return {
      label: "Reconnecting",
      sentence: "Restoring live updates. Nothing will resend automatically.",
      offline: false,
    };
  return null;
}

function subscribeOnline(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** The browser's network state; the server render assumes online. */
export function useOnline() {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}
