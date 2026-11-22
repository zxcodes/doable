import "@tanstack/react-start/server-only";
import {
  REVIEWER_LIMIT_MESSAGE,
  REVIEWER_TURNS_PER_DAY,
  reviewerForOwner,
} from "../auth/reviewers.server";
import { runningDockerProjects } from "./sandbox-docker.server";
import { runningFargateSandboxes } from "./sandbox-fargate.server";
import { cachedProjectSandbox, retireProjectSandbox, sandboxStarting } from "./sandbox.server";
import {
  listProjects,
  readDailyTurns,
  refundDailyTurn,
  spendDailyAllowance,
  type Project,
} from "./store.server";

/**
 * Server-enforced reviewer guardrails (`CONTRACT.md` "Reviewer accounts"): one running app at a
 * time (both sides of a race count as one), and REVIEWER_TURNS_PER_DAY sends per UTC day. The
 * owner's own account is never limited here.
 */
const creationsPerDay = 10;

export class ReviewerLimitError extends Error {
  /** `apps`: another app holds the reviewer's sandbox; `turns`: today's turns are spent. */
  readonly kind: "apps" | "turns" | "creations";
  constructor(kind: "apps" | "turns" | "creations") {
    super(
      kind === "creations"
        ? `Reviewer limit reached: you can create ${creationsPerDay} apps per UTC day. Reopen an existing app or try again after midnight UTC.`
        : kind === "turns"
          ? `${REVIEWER_LIMIT_MESSAGE} Your ${REVIEWER_TURNS_PER_DAY} messages reset at midnight UTC.`
          : "Reviewer limit reached: one app runs at a time. Stop the turn in your other app or wait for it to finish, then try again.",
    );
    this.name = "ReviewerLimitError";
    this.kind = kind;
  }
}

/** The relay's answer to a reviewer over a limit: 429, marked so a HEAD probe (no body) can tell. */
export function reviewerLimitResponse(error: ReviewerLimitError) {
  return new Response(error.message, {
    status: 429,
    headers: {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
      "x-doable-reviewer-limit": error.kind,
    },
  });
}

const utcDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

// Sandboxes asked to exit recently: ECS (or Docker) can report them running for a while after.
const retiredAt = new Map<string, number>();
const retiredMs = 60_000;
const admissions = new Map<string, Promise<unknown>>();

function serial<T>(owner: string, run: () => Promise<T>): Promise<T> {
  const next = (admissions.get(owner) ?? Promise.resolve()).catch(() => undefined).then(run);
  admissions.set(owner, next);
  return next.finally(() => {
    if (admissions.get(owner) === next) admissions.delete(owner);
  });
}

/** Projects with a sandbox running or starting, from one listing; never starts one. */
async function runningProjectIds() {
  if (process.env.DOABLE_SANDBOX_DRIVER === "fargate")
    return new Set((await runningFargateSandboxes()).keys());
  return runningDockerProjects();
}

/**
 * Makes room for a reviewer's app before its sandbox starts: every other app of theirs that is
 * running is asked to sleep (`POST /retire`, which an idle sandbox accepts), and when one refuses
 * (a turn or a queued prompt) this throws ReviewerLimitError("apps"). `group` is the app and,
 * for a race, its other side, which may run beside it.
 */
async function makeRoom(ownerId: string, group: ReadonlySet<string>, now = Date.now()) {
  // A busy archived race side can refuse retirement. Hiding it from the sidebar does not free it.
  const [projects, running] = await Promise.all([listProjects(ownerId, true), runningProjectIds()]);
  for (const [id, at] of retiredAt) if (now - at > retiredMs) retiredAt.delete(id);
  const others = projects.filter(
    (project) =>
      !group.has(project.id) &&
      !retiredAt.has(project.id) &&
      (running.has(project.id) || sandboxStarting(project.id)),
  );
  for (const project of others) {
    if (sandboxStarting(project.id) || !(await retireProjectSandbox(project.id)))
      throw new ReviewerLimitError("apps");
    retiredAt.set(project.id, now);
  }
  // These are about to start: a recent retirement no longer says they are stopped.
  for (const id of group) retiredAt.delete(id);
}

/** The app and, while it races, its other side. */
async function raceGroup(ownerId: string, project: Pick<Project, "id" | "raceId">) {
  const group = new Set([project.id]);
  if (project.raceId)
    for (const other of await listProjects(ownerId))
      if (other.raceId === project.raceId) group.add(other.id);
  return group;
}

/**
 * Runs `start` (a sandbox start, or anything that starts one) once the owner may: at once for the
 * owner's own account or a sandbox already running or starting, else for a reviewer after
 * makeRoom. Admissions are serialized per reviewer and `start` is called inside the turn, so
 * two tabs cannot both pass; the turn ends once `start` is under way, not when it finishes.
 */
export async function admitSandbox<T>(
  ownerId: string,
  project: Pick<Project, "id" | "raceId">,
  start: () => Promise<T>,
): Promise<T> {
  if (!reviewerForOwner(ownerId)) return start();
  const gate = await serial(ownerId, async () => {
    if (
      retiredAt.has(project.id) ||
      (!cachedProjectSandbox(project.id) &&
        !sandboxStarting(project.id) &&
        !(await runningProjectIds()).has(project.id))
    )
      await makeRoom(ownerId, await raceGroup(ownerId, project));
    return { started: start() };
  });
  return gate.started;
}

/**
 * Like admitSandbox for apps that do not exist yet (a new app, or both sides of a new race):
 * `create` runs once the reviewer's other apps made room.
 */
export async function admitNewApps<T>(
  ownerId: string,
  ids: readonly string[],
  create: () => Promise<T>,
): Promise<T> {
  if (!reviewerForOwner(ownerId)) return create();
  return serial(ownerId, async () => {
    await makeRoom(ownerId, new Set(ids));
    if (!(await spendDailyAllowance(ownerId, utcDay(), creationsPerDay, "apps")))
      throw new ReviewerLimitError("creations");
    return create();
  });
}

/**
 * Counts a reviewer's send against today's turns, or throws ReviewerLimitError("turns"). Returns
 * a refund for a send the sandbox did not accept; a no-op for the owner.
 */
export async function spendReviewerTurn(ownerId: string, now = Date.now()) {
  if (!reviewerForOwner(ownerId)) return async () => {};
  const day = utcDay(now);
  if (!(await spendDailyAllowance(ownerId, day, REVIEWER_TURNS_PER_DAY, "turns")))
    throw new ReviewerLimitError("turns");
  return () =>
    refundDailyTurn(ownerId, day).catch(() =>
      console.error("Could not give back a reviewer turn", ownerId),
    );
}

/** A reviewer's turns left today (null for the owner, who has no such limit). */
export async function reviewerTurnsLeft(ownerId: string, now = Date.now()) {
  if (!reviewerForOwner(ownerId)) return null;
  const used = await readDailyTurns(ownerId, utcDay(now));
  return { left: Math.max(0, REVIEWER_TURNS_PER_DAY - used), perDay: REVIEWER_TURNS_PER_DAY };
}
