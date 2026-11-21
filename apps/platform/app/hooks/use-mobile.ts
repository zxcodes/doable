import * as React from "react";

const MOBILE_BREAKPOINT = 768;
const MOBILE_QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`;

function subscribeToMobileLayout(onChange: () => void) {
  const query = window.matchMedia(MOBILE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function mobileLayoutSnapshot() {
  return window.matchMedia(MOBILE_QUERY).matches;
}

function serverMobileLayoutSnapshot() {
  return false;
}

/**
 * A fixed-size embedded surface (the landing's workspace preview) sets its own layout instead
 * of following the browser window; null follows the window.
 */
export const FixedMobileLayoutContext = React.createContext<boolean | null>(null);

export function useIsMobile() {
  const fixed = React.useContext(FixedMobileLayoutContext);
  const isMobile = React.useSyncExternalStore(
    subscribeToMobileLayout,
    mobileLayoutSnapshot,
    serverMobileLayoutSnapshot,
  );
  return fixed ?? isMobile;
}
