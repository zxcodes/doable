// The web retires an idle sandbox to free a thread slot. A sandbox with a turn running, a prompt
// waiting or a request still in flight refuses, so retiring never loses work.

/** What keeps this runtime from retiring now, or null when it may exit. */
export function retireBlocker({ active, queued, requests }) {
  if (active) return "turn";
  if (queued !== null) return "queue";
  if (requests > 0) return "request";
  return null;
}

/** Answers `POST /retire`: 409 while busy; otherwise 202, then `exit` once the answer is out. */
export function retire(state, exit) {
  const blocker = retireBlocker(state);
  if (blocker) return Response.json({ blocker }, { status: 409 });
  setTimeout(exit, 100);
  return new Response(null, { status: 202 });
}
