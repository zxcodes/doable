import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  paginateQuery,
  PutCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { z } from "zod";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const projectsTable = process.env.DOABLE_PROJECTS_TABLE ?? "doable-projects";
const ownerIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const idSchema = z.uuid();
const timestamp = z.iso.datetime({ precision: 3 });
export const ThreadAgentSchema = z.enum(["claude", "codex"]);
/** Runtime turn status, as `GET /status` reports it. */
export const ThreadStatusSchema = z.enum([
  "not-started",
  "working",
  "ready",
  "stopped",
  "failed",
  "limited",
]);
const projectSchema = z.object({
  ownerId: ownerIdSchema,
  id: idSchema,
  title: z.string().trim().min(1).max(200),
  createdAt: timestamp,
  updatedAt: timestamp,
  localChat: z.literal(true).optional(),
  agent: ThreadAgentSchema.default("claude"),
  // The last status read from the running sandbox, shown while it is stopped.
  lastStatus: ThreadStatusSchema.optional().catch(undefined),
  // A race: two apps created together from one prompt, one per agent, until one is kept.
  raceId: idSchema.optional(),
  raceSide: ThreadAgentSchema.optional(),
  // The race side that was not kept: never listed again.
  archived: z.literal(true).optional(),
});

export type Project = z.infer<typeof projectSchema>;

export async function listProjects(ownerId: string, includeArchived = false): Promise<Project[]> {
  const projects: Project[] = [];
  for await (const page of paginateQuery(
    { client: db },
    {
      TableName: projectsTable,
      KeyConditionExpression: "ownerId = :owner",
      ExpressionAttributeValues: { ":owner": ownerIdSchema.parse(ownerId) },
      ConsistentRead: true,
    },
  )) {
    for (const item of page.Items ?? []) {
      if (item.archived === true && !includeArchived) continue;
      if (item.localChat === true || item.id === process.env.DOABLE_LOCAL_SESSION_ID)
        projects.push(projectSchema.parse(item));
    }
  }
  return projects.sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id),
  );
}

export async function getProject(ownerId: string, projectId: string): Promise<Project | null> {
  const { Item } = await db.send(
    new GetCommand({
      TableName: projectsTable,
      Key: { ownerId: ownerIdSchema.parse(ownerId), id: idSchema.parse(projectId) },
      ConsistentRead: true,
    }),
  );
  return Item ? projectSchema.parse(Item) : null;
}

export async function createProject(
  ownerId: string,
  input: { title: string; agent?: Project["agent"] },
  id: string,
) {
  const now = new Date().toISOString();
  const project = projectSchema.parse({
    ownerId,
    id,
    ...input,
    localChat: true,
    lastStatus: "not-started",
    createdAt: now,
    updatedAt: now,
  });
  await db.send(
    new PutCommand({
      TableName: projectsTable,
      Item: project,
      ConditionExpression: "attribute_not_exists(id)",
    }),
  );
  return project;
}

const raceSides = ThreadAgentSchema.options;

/**
 * Both sides of a race in one transaction, so a race never exists with one app: Claude's and
 * Codex's projects share the title and `raceId`, and each records its side as its agent.
 */
export async function createRace(
  ownerId: string,
  input: { title: string },
  ids: { raceId: string } & Record<Project["agent"], string>,
) {
  const now = new Date().toISOString();
  const projects = raceSides.map((side) =>
    projectSchema.parse({
      ownerId,
      id: ids[side],
      title: input.title,
      agent: side,
      raceId: ids.raceId,
      raceSide: side,
      localChat: true,
      lastStatus: "not-started",
      createdAt: now,
      updatedAt: now,
    }),
  );
  await db.send(
    new TransactWriteCommand({
      TransactItems: projects.map((project) => ({
        Put: {
          TableName: projectsTable,
          Item: project,
          ConditionExpression: "attribute_not_exists(id)",
        },
      })),
    }),
  );
  return projects;
}

/** The race's two listed projects, Claude's first; null unless both sides are there. */
export async function listRace(ownerId: string, raceId: string) {
  const id = idSchema.parse(raceId);
  const projects = (await listProjects(ownerId)).filter((project) => project.raceId === id);
  const claude = projects.find((project) => project.raceSide === "claude");
  const codex = projects.find((project) => project.raceSide === "codex");
  return projects.length === 2 && claude && codex ? { claude, codex } : null;
}

/**
 * Ends a race. Keeping one side makes it a normal app and archives the other; keeping both makes
 * both normal apps. Each update requires the project to still be in this race, so a second
 * settle (another tab) changes nothing. Returns the race and its archived project, if any, or
 * null when the race is no longer there.
 */
export async function settleRace(
  ownerId: string,
  raceId: string,
  /** The project id to keep, or `both`. */
  keep: string,
) {
  const race = await listRace(ownerId, raceId);
  if (!race) return null;
  const sides = [race.claude, race.codex];
  if (keep !== "both" && !sides.some((project) => project.id === keep)) return null;
  const now = new Date().toISOString();
  try {
    await db.send(
      new TransactWriteCommand({
        TransactItems: sides.map((project) => {
          const kept = keep === "both" || project.id === keep;
          return {
            Update: {
              TableName: projectsTable,
              Key: { ownerId: ownerIdSchema.parse(ownerId), id: project.id },
              UpdateExpression: kept
                ? "REMOVE raceId, raceSide SET updatedAt = :now"
                : "REMOVE raceId, raceSide SET archived = :archived",
              ConditionExpression: "raceId = :race",
              ExpressionAttributeValues: kept
                ? { ":race": project.raceId, ":now": now }
                : { ":race": project.raceId, ":archived": true },
            },
          };
        }),
      }),
    );
  } catch (error) {
    // Another settle got there first.
    if (error instanceof Error && error.name === "TransactionCanceledException") return null;
    throw error;
  }
  return {
    race,
    archived: sides.find((project) => keep !== "both" && project.id !== keep) ?? null,
  };
}

export async function writeProjectStatus(
  ownerId: string,
  projectId: string,
  status: z.infer<typeof ThreadStatusSchema>,
) {
  await db.send(
    new UpdateCommand({
      TableName: projectsTable,
      Key: { ownerId: ownerIdSchema.parse(ownerId), id: idSchema.parse(projectId) },
      UpdateExpression: "SET lastStatus = :status",
      ConditionExpression: "attribute_exists(id)",
      ExpressionAttributeValues: { ":status": ThreadStatusSchema.parse(status) },
    }),
  );
}

/** Owner-scoped connection credentials share the projects table; they are never projects. */
export type ConnectionKind = "codex" | "claude";

export async function readConnectionSecret(ownerId: string, kind: ConnectionKind) {
  const { Item } = await db.send(
    new GetCommand({
      TableName: projectsTable,
      Key: { ownerId: ownerIdSchema.parse(ownerId), id: `connection:${kind}` },
      ConsistentRead: true,
    }),
  );
  return Item ? z.string().parse(Item.ciphertext) : null;
}

export async function writeConnectionSecret(
  ownerId: string,
  kind: ConnectionKind,
  ciphertext: string,
) {
  await db.send(
    new PutCommand({
      TableName: projectsTable,
      Item: { ownerId: ownerIdSchema.parse(ownerId), id: `connection:${kind}`, ciphertext },
    }),
  );
}

/**
 * Agent turns an owner started on one UTC day, kept as a `usage:turns:<day>` row beside their
 * projects (never listed as one). Only reviewer accounts are counted.
 */
function usageKey(ownerId: string, day: string, kind: "apps" | "turns") {
  return { ownerId: ownerIdSchema.parse(ownerId), id: `usage:${kind}:${z.iso.date().parse(day)}` };
}

const slotSchema = z.object({ launch: z.uuid(), task: z.string().min(1).optional(), at: z.int() });

/** One durable Fargate slot per public login, including during a rolling web deploy. */
export async function readReviewerSlot(ownerId: string) {
  const { Item } = await db.send(
    new GetCommand({
      TableName: projectsTable,
      Key: { ownerId, id: "reviewer:slot" },
      ConsistentRead: true,
    }),
  );
  return Item ? slotSchema.parse(Item) : null;
}

export async function writeReviewerSlot(
  ownerId: string,
  previous: string | undefined,
  slot: z.infer<typeof slotSchema>,
) {
  try {
    await db.send(
      new PutCommand({
        TableName: projectsTable,
        Item: { ownerId, id: "reviewer:slot", ...slot },
        ConditionExpression: previous ? "launch = :previous" : "attribute_not_exists(id)",
        ExpressionAttributeValues: previous ? { ":previous": previous } : undefined,
      }),
    );
    return true;
  } catch (error) {
    if (error instanceof Error && error.name === "ConditionalCheckFailedException") return false;
    throw error;
  }
}

export async function readDailyTurns(ownerId: string, day: string) {
  const { Item } = await db.send(
    new GetCommand({
      TableName: projectsTable,
      Key: usageKey(ownerId, day, "turns"),
      ConsistentRead: true,
    }),
  );
  return Item ? z.int().nonnegative().parse(Item.turns) : 0;
}

/** Reserve one daily app creation or turn before side effects, across web processes. */
export async function spendDailyAllowance(
  ownerId: string,
  day: string,
  max: number,
  kind: "apps" | "turns",
) {
  try {
    await db.send(
      new UpdateCommand({
        TableName: projectsTable,
        Key: usageKey(ownerId, day, kind),
        UpdateExpression: "ADD #used :one",
        ConditionExpression: "attribute_not_exists(#used) OR #used < :max",
        ExpressionAttributeNames: { "#used": kind },
        ExpressionAttributeValues: { ":one": 1, ":max": max },
      }),
    );
    return true;
  } catch (error) {
    if (error instanceof Error && error.name === "ConditionalCheckFailedException") return false;
    throw error;
  }
}

/** Gives back a counted turn the sandbox did not accept. */
export async function refundDailyTurn(ownerId: string, day: string) {
  try {
    await db.send(
      new UpdateCommand({
        TableName: projectsTable,
        Key: usageKey(ownerId, day, "turns"),
        UpdateExpression: "ADD turns :minus",
        ConditionExpression: "turns > :zero",
        ExpressionAttributeValues: { ":minus": -1, ":zero": 0 },
      }),
    );
  } catch (error) {
    // Nothing was counted that day: nothing to give back.
    if (!(error instanceof Error && error.name === "ConditionalCheckFailedException")) throw error;
  }
}
