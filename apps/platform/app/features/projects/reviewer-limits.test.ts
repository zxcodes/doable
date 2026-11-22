import { beforeEach, expect, mock, test } from "bun:test";

// A reviewer's apps and which sandboxes run, as the store and the driver would answer.
type App = { id: string; raceId?: string };
let apps: App[] = [];
let running = new Set<string>();
let busy = new Set<string>();
const retired: string[] = [];
// The per-day turn counter, with DynamoDB's conditional add.
const turns = new Map<string, number>();

void mock.module("./store.server", () => ({
  listProjects: async () => apps,
  readDailyTurns: async (owner: string, day: string) => turns.get(`${owner}/${day}`) ?? 0,
  spendDailyAllowance: async (owner: string, day: string, max: number, kind: string) => {
    const key = kind === "turns" ? `${owner}/${day}` : `${owner}/${day}/apps`;
    const used = turns.get(key) ?? 0;
    if (used >= max) return false;
    turns.set(key, used + 1);
    return true;
  },
  refundDailyTurn: async (owner: string, day: string) => {
    turns.set(`${owner}/${day}`, Math.max(0, (turns.get(`${owner}/${day}`) ?? 0) - 1));
  },
}));
void mock.module("./sandbox-docker.server", () => ({
  runningDockerProjects: async () => new Set(running),
}));
void mock.module("./sandbox-fargate.server", () => ({
  runningFargateSandboxes: async () => new Map([...running].map((id) => [id, {}])),
}));
void mock.module("./sandbox.server", () => ({
  cachedProjectSandbox: () => null,
  sandboxStarting: () => false,
  retireProjectSandbox: async (id: string) => {
    // An idle sandbox accepts; one with a turn or a queued prompt refuses.
    if (busy.has(id)) return false;
    retired.push(id);
    running.delete(id);
    return true;
  },
}));

const { admitNewApps, admitSandbox, ReviewerLimitError, reviewerTurnsLeft, spendReviewerTurn } =
  await import("./reviewer-limits.server");

const first = crypto.randomUUID();
const second = crypto.randomUUID();
const raceClaude = crypto.randomUUID();
const raceCodex = crypto.randomUUID();
const raceId = crypto.randomUUID();
const start = () => Promise.resolve("started");
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: Error) => error,
  );

beforeEach(() => {
  apps = [{ id: first }, { id: second }, { id: raceClaude, raceId }, { id: raceCodex, raceId }];
  running = new Set();
  busy = new Set();
  retired.length = 0;
  turns.clear();
});

test("the owner's own apps are never limited", async () => {
  running = new Set([first, second, raceClaude]);
  busy = new Set([first, second, raceClaude]);
  expect(await admitSandbox("4242", { id: raceCodex }, start)).toBe("started");
  expect(await admitNewApps("4242", [crypto.randomUUID()], start)).toBe("started");
  expect(retired).toEqual([]);
});

test("a reviewer runs one app at a time: an idle one is put to sleep, a busy one refuses", async () => {
  running = new Set([first]);
  expect(await admitSandbox("reviewer-1", { id: second }, start)).toBe("started");
  expect(retired).toEqual([first]);

  // The driver can still list the just-retired first app when the reviewer reopens it.
  running = new Set([first, second]);
  busy = new Set([second]);
  let started = false;
  const refused = await failure(
    admitSandbox("reviewer-1", { id: first }, async () => {
      started = true;
      return "started";
    }),
  );
  expect(refused).toBeInstanceOf(ReviewerLimitError);
  expect(refused?.message).toStartWith("Reviewer limit reached");
  expect(started).toBe(false);

  // An app already running is never held back by the limit.
  expect(await admitSandbox("reviewer-1", { id: second }, start)).toBe("started");
});

test("both sides of a race run together, and nothing else beside them", async () => {
  running = new Set([raceClaude]);
  expect(await admitSandbox("reviewer-2", { id: raceCodex, raceId }, start)).toBe("started");
  expect(retired).toEqual([]);

  running = new Set([raceClaude, raceCodex]);
  expect(await admitSandbox("reviewer-2", { id: first }, start)).toBe("started");
  expect(retired.sort()).toEqual([raceClaude, raceCodex].sort());

  // A new race makes room the same way, and refuses while another app is mid-turn.
  running = new Set([first]);
  busy = new Set([first]);
  const pair = [crypto.randomUUID(), crypto.randomUUID()] as const;
  expect(await failure(admitNewApps("reviewer-2", pair, start))).toBeInstanceOf(ReviewerLimitError);
  busy.clear();
  expect(await admitNewApps("reviewer-2", pair, start)).toBe("started");
});

test("a reviewer gets 30 turns a UTC day, and a refused send is given back", async () => {
  const day = Date.parse("2026-11-22T08:00:00.000Z");
  expect(await reviewerTurnsLeft("reviewer-3", day)).toEqual({ left: 30, perDay: 30 });
  for (let index = 0; index < 29; index++) await spendReviewerTurn("reviewer-3", day);
  const refund = await spendReviewerTurn("reviewer-3", day);
  expect(await reviewerTurnsLeft("reviewer-3", day)).toEqual({ left: 0, perDay: 30 });
  const spent = await failure(spendReviewerTurn("reviewer-3", day));
  expect(spent).toBeInstanceOf(ReviewerLimitError);
  expect(spent?.message).toStartWith("Reviewer limit reached for today");

  await refund();
  expect((await reviewerTurnsLeft("reviewer-3", day))?.left).toBe(1);
  // Each reviewer has their own count, and the next UTC day starts again.
  expect((await reviewerTurnsLeft("reviewer-4", day))?.left).toBe(30);
  expect((await reviewerTurnsLeft("reviewer-3", day + 16 * 60 * 60 * 1000))?.left).toBe(30);
  // The owner is not counted.
  expect(await reviewerTurnsLeft("4242", day)).toBeNull();
  await spendReviewerTurn("4242", day);
  expect(turns.has(`4242/2026-11-22`)).toBe(false);
});
