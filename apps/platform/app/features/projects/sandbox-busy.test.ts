import { expect, test } from "bun:test";

import { recordSandboxBusy, takeSandboxBusy } from "./sandbox.server";

const id = "8f1d1c1e-4a4e-4c55-9b8a-1f0f2b6c9d10";

test("a busy start reaches every prober for a few seconds, then the next probe starts again", () => {
  const failedAt = 1_000_000;
  recordSandboxBusy(id, failedAt);
  // The readiness poll hears it first; the waiting first message probes 1.5 s later.
  expect(takeSandboxBusy(id, failedAt + 10_000)).toBe(true);
  expect(takeSandboxBusy(id, failedAt + 11_500)).toBe(true);
  expect(takeSandboxBusy(id, failedAt + 14_900)).toBe(true);
  // Past the report window the flag is gone, so the probe after that starts the sandbox again.
  expect(takeSandboxBusy(id, failedAt + 15_100)).toBe(false);
  expect(takeSandboxBusy(id, failedAt + 15_200)).toBe(false);
});

test("a busy start nobody probed for a minute is not reported", () => {
  const failedAt = 2_000_000;
  recordSandboxBusy(id, failedAt);
  expect(takeSandboxBusy(id, failedAt + 61_000)).toBe(false);
});
