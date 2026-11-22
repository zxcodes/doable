import "@tanstack/react-start/server-only";
import { z } from "zod";

/**
 * Hackathon reviewer accounts: five fixed email and password logins that share one password
 * (`DOABLE_REVIEWER_PASSWORD`, published for reviewers, so treat it as public). They exist only
 * while `DOABLE_REVIEWERS=on` and before `DOABLE_REVIEWERS_UNTIL`; outside that window sign-in is
 * refused and an existing reviewer session reads as signed out. Each reviewer is its own owner
 * (`reviewer-<n>`), which can never be a GitHub ID (those are numeric).
 */
export const REVIEWER_COUNT = 5;
const reviewerDomain = "doable.farmaan.dev";
/** Agent turns (sends) a reviewer may start per UTC day, across all of their apps. */
export const REVIEWER_TURNS_PER_DAY = 30;
export const REVIEWER_LIMIT_MESSAGE = "Reviewer limit reached for today.";

const reviewerOwner = /^reviewer-([1-9]\d*)$/u;

export type ReviewerAccount = { number: number; email: string; ownerId: string; name: string };

export const reviewerAccounts: readonly ReviewerAccount[] = Array.from(
  { length: REVIEWER_COUNT },
  (_, index) => ({
    number: index + 1,
    email: `reviewer${index + 1}@${reviewerDomain}`,
    ownerId: `reviewer-${index + 1}`,
    name: `Reviewer ${index + 1}`,
  }),
);

/** The reviewer an owner ID belongs to, or undefined for everyone else. */
export function reviewerForOwner(ownerId: string) {
  const number = Number(reviewerOwner.exec(ownerId)?.[1]);
  return reviewerAccounts.find((account) => account.number === number);
}

const seededUser = z.object({ reviewer: z.string().nullish(), githubId: z.string().nullish() });

/** The reviewer a Better Auth user record was seeded as (its server-only `reviewer` field). */
export function reviewerForUser(user: { id: string; email: string }) {
  const fields = seededUser.safeParse(user).data;
  // A GitHub account is never a reviewer, whatever its email.
  if (!fields?.reviewer || fields.githubId) return undefined;
  return reviewerAccounts.find((account) => String(account.number) === fields.reviewer);
}

const until = z.union([
  // A date alone means through the end of that UTC day.
  z.iso.date().transform((day) => Date.parse(`${day}T00:00:00.000Z`) + 24 * 60 * 60 * 1000),
  z.iso.datetime({ offset: true }).transform((value) => Date.parse(value)),
]);

/**
 * Reviewer mode as configured, failing closed: it is on only with `DOABLE_REVIEWERS=on`, a
 * password of at least 12 characters and a valid `DOABLE_REVIEWERS_UNTIL` still in the future.
 */
export function reviewerMode(env: NodeJS.ProcessEnv = process.env, now = Date.now()) {
  if (env.DOABLE_REVIEWERS?.trim() !== "on") return null;
  const password = env.DOABLE_REVIEWER_PASSWORD ?? "";
  const end = until.safeParse(env.DOABLE_REVIEWERS_UNTIL?.trim());
  if (password.length < 12 || password.length > 128 || !end.success || now >= end.data) return null;
  return { password, until: new Date(end.data).toISOString() };
}

/** A Codex sandbox receives an access token. Never lend an owner's token to a reviewer. */
export function codexOwnerFor(ownerId: string) {
  return reviewerForOwner(ownerId) ? null : ownerId;
}

export class ReviewerClaudeError extends Error {
  constructor() {
    super("Reviewer Claude access isn't configured");
    this.name = "ReviewerClaudeError";
  }
}

/** Select a credential source, never a credential value. Every reviewer sandbox uses this. */
export function sandboxClaudeSource(ownerId: string, env: NodeJS.ProcessEnv = process.env) {
  const fargate = env.DOABLE_SANDBOX_DRIVER === "fargate";
  const ownerSource = fargate ? env.DOABLE_CLAUDE_SECRET_ARN : env.DOABLE_LOCAL_TOKEN_FILE;
  if (!reviewerForOwner(ownerId)) return ownerSource;
  const source = fargate
    ? env.DOABLE_REVIEWER_CLAUDE_SECRET_ARN
    : env.DOABLE_LOCAL_REVIEWER_TOKEN_FILE;
  if (!source || source === ownerSource) throw new ReviewerClaudeError();
  if (
    fargate &&
    !/^arn:aws:secretsmanager:us-west-2:\d{12}:secret:doable\/claude-reviewer-[A-Za-z0-9]{6}$/u.test(
      source,
    )
  )
    throw new ReviewerClaudeError();
  return source;
}
