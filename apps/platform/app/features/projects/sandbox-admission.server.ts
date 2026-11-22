import { z } from "zod";

/** A sandbox used for chat this recently may be about to receive a message; it is never retired. */
const retireAfterIdleMs = 30_000;
/** A turn whose journal and chat have both been silent this long looks hung. */
export const hungAfterMs = 20 * 60_000;
/**
 * A task ECS reports running whose runtime has failed `/status` and `/ping` for this long, with
 * no answer in between, is dead. Failures further apart than `unansweredStreakMs` start over.
 */
export const unansweredStopMs = 2 * 60_000;
const unansweredStreakMs = 3 * 60_000;
/** A preview leased this recently is in use: its sandbox is retired after unused ones. */
const previewInUseMs = 2 * 60_000;

/**
 * What a running sandbox's private `GET /status` reports about how it is being used. `idleMs`
 * counts chat use only (preview leases are not chat use). `journalIdleMs` is newer: runtimes
 * from before it omit it, and their turns are never treated as hung.
 */
export const runtimeActivity = z.object({
  active: z.boolean(),
  queued: z.boolean(),
  empty: z.boolean(),
  idleMs: z.number().nonnegative(),
  viewers: z.int().nonnegative(),
  journalIdleMs: z.number().nonnegative().optional(),
  // Null until the gateway first leases the preview; absent from older runtimes.
  previewIdleMs: z.number().nonnegative().nullish(),
});
type RuntimeActivity = z.infer<typeof runtimeActivity>;

/**
 * One running thread task as admission sees it: `known` answered with its activity; `unknown`
 * answered with something this web does not read (an older runtime; `status` is its turn status
 * when the body names one); `slow` failed `/status` but answered `/ping`, so it is alive and never
 * a candidate; `unanswered` failed both, for `forMs` so far. `opening` marks a project this web
 * just created or claimed whose first message has not been delivered yet.
 */
export type ThreadRead =
  | { kind: "known"; activity: RuntimeActivity }
  | { kind: "unknown"; status?: string }
  | { kind: "slow" }
  | { kind: "unanswered"; forMs: number };

/** A runtime's run of failed reads: when it started and the latest failure. */
export type UnansweredStreak = { since: number; last: number };

/** Extends a streak with a failure at `now`, or starts one when the last failure is too old. */
export function noteUnanswered(previous: UnansweredStreak | undefined, now: number) {
  return previous && now - previous.last <= unansweredStreakMs
    ? { since: previous.since, last: now }
    : { since: now, last: now };
}
export type ThreadTask = { arn: string; projectId: string; opening: boolean; read: ThreadRead };

export type RetireCandidate = RuntimeActivity & { opening?: boolean };

/** Whether a sandbox can be asked to exit now: no turn, no queued prompt, no recent chat use. */
function retirable(entry: RetireCandidate) {
  return !entry.active && !entry.queued && !entry.opening && entry.idleMs >= retireAfterIdleMs;
}

/**
 * The running sandboxes a start may retire, best first. Never one with a turn running, a queued
 * prompt, recent chat use or an opening message on its way. Unclaimed warm sandboxes (empty
 * journal) go first, then sandboxes no page is streaming (an open preview alone does not count:
 * a background tab's iframe would otherwise hold a slot forever), then the one idle the longest.
 */
export function retirementOrder<T extends RetireCandidate>(candidates: T[]) {
  // Within each tier a preview someone is looking at goes after one nobody is.
  const previewInUse = (entry: RetireCandidate) =>
    entry.previewIdleMs !== undefined &&
    entry.previewIdleMs !== null &&
    entry.previewIdleMs < previewInUseMs;
  return candidates
    .filter(retirable)
    .sort(
      (a, b) =>
        Number(b.empty) - Number(a.empty) ||
        Number(a.viewers > 0) - Number(b.viewers > 0) ||
        Number(previewInUse(a)) - Number(previewInUse(b)) ||
        b.idleMs - a.idleMs,
    );
}

/** An active turn with no journal record and no chat use for `hungAfterMs`. */
function looksHung(activity: RuntimeActivity) {
  return (
    activity.active &&
    activity.journalIdleMs !== undefined &&
    activity.journalIdleMs >= hungAfterMs &&
    activity.idleMs >= hungAfterMs
  );
}

/**
 * `retire` asks the runtime to exit (`POST /retire`) and gives up if it refuses; `retire-or-stop`
 * also stops the task with ECS when `stopAfterRetire` allows it; `stop` stops the task with ECS
 * at once. `reason` is the ECS stop reason.
 */
export type RoomStep = {
  task: ThreadTask;
  action: "retire" | "retire-or-stop" | "stop";
  reason: string;
};

/**
 * How a start at the cap frees slots, in order, until it has enough: dead runtimes first (they
 * serve nobody), then idle sandboxes in `retirementOrder`, then older runtimes this web cannot
 * read (unless they say they are busy), and only then a turn that looks hung, the longest silent
 * first. A sandbox with recent activity is never stopped.
 */
export function roomPlan(tasks: ThreadTask[]): RoomStep[] {
  const dead = tasks.filter(
    (task) => task.read.kind === "unanswered" && task.read.forMs >= unansweredStopMs,
  );
  const known = tasks.flatMap((task) =>
    task.read.kind === "known" ? [{ ...task.read.activity, opening: task.opening, task }] : [],
  );
  const old = tasks.filter((task) => task.read.kind === "unknown" && !task.opening);
  const hung = known
    .filter((entry) => looksHung(entry))
    .sort((a, b) => (b.journalIdleMs ?? 0) - (a.journalIdleMs ?? 0));
  return [
    ...dead.map((task) => ({
      task,
      action: "stop" as const,
      reason: "Doable: unreachable sandbox",
    })),
    ...retirementOrder(known).map(({ task }) => ({
      task,
      action: "retire" as const,
      reason: "Doable: idle sandbox",
    })),
    ...old.map((task) => ({
      task,
      action: "retire-or-stop" as const,
      reason: "Doable: old runtime",
    })),
    ...hung.map(({ task }) => ({ task, action: "stop" as const, reason: "Doable: hung sandbox" })),
  ];
}

/**
 * After a release, whether the project's own running sandbox (on an older image) is replaced
 * now. Only when it could be retired by the same rules; a busy one keeps serving and rolls at its
 * next idle moment. An older runtime this web cannot read rolls unless `/retire` says it is busy;
 * one that does not answer is left alone (it may still be booting).
 */
export function rollAction(read: ThreadRead, opening: boolean): "retire-or-stop" | null {
  if (read.kind === "unknown") return opening ? null : "retire-or-stop";
  if (read.kind === "known" && retirable({ ...read.activity, opening })) return "retire-or-stop";
  return null;
}

/**
 * After `/retire` did not answer 202, whether the task may be stopped with ECS anyway: only when
 * the runtime predates `/retire` (404 or 405) and its status does not say a turn is running. A
 * timeout, a 409 or any other answer leaves it running.
 */
export function stopAfterRetire(retireStatus: number | undefined, read: ThreadRead) {
  if (retireStatus !== 404 && retireStatus !== 405) return false;
  if (read.kind === "known") return !read.activity.active && !read.activity.queued;
  return read.kind === "unknown" && read.status !== "working";
}

/**
 * Whether a running task should move to the current thread image: it runs another image and
 * started before this web process booted. During a rolling web deploy the old web task never
 * rolls a sandbox the new one started, so the two never replace each other's sandboxes.
 */
export function runtimeOutdated(
  task: { image?: string; startedAt?: Date },
  currentImage: string,
  webBootedAt: Date,
) {
  return (
    task.image !== undefined &&
    task.image !== currentImage &&
    task.startedAt !== undefined &&
    task.startedAt.getTime() < webBootedAt.getTime()
  );
}
