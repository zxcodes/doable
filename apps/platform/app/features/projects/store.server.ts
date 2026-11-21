import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  TransactionCanceledException,
} from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  paginateQuery,
  PutCommand,
  type QueryCommandInput,
  TransactWriteCommand,
  type TransactWriteCommandInput,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { z } from "zod";

import type { ProjectStatus } from "../workspace/model";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const projectsTable = process.env.DOABLE_PROJECTS_TABLE ?? "doable-projects";
const turnsTable = process.env.DOABLE_TURNS_TABLE ?? "doable-turns";
// The web Lambda can run for at most 15 minutes. An abandoned turn must not lock the project forever.
const turnLeaseMs = 16 * 60 * 1000;
const maxEventBytes = 256 * 1024;
const ownerIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const idSchema = z.uuid();
const timestamp = z.iso.datetime({ precision: 3 });
const repositorySchema = z
  .string()
  .max(256)
  .regex(/^[\w.-]+\/[\w.-]+$/);
const leaseSchema = z.object({ id: idSchema, expiresAt: z.int().nonnegative() });
export const previewSchema = z.object({
  url: z.url().refine((value) => {
    const url = new URL(value);
    return (
      url.protocol === "https:" ||
      (process.env.DOABLE_LOCAL_RUNTIME_URL !== undefined &&
        url.protocol === "http:" &&
        url.hostname === "127.0.0.1" &&
        url.origin === process.env.DOABLE_LOCAL_PREVIEW_ORIGIN &&
        !url.username &&
        !url.password)
    );
  }, "Expected HTTPS or the configured local preview origin"),
  revisionId: idSchema,
  gitSha: z.string().regex(/^[0-9a-f]{40}$/),
  buildMs: z.int().nonnegative(),
});
const projectSchema = z
  .object({
    ownerId: ownerIdSchema,
    id: idSchema,
    title: z.string().trim().min(1).max(200),
    createdAt: timestamp,
    updatedAt: timestamp,
    localChat: z.literal(true).optional(),
    repository: repositorySchema.optional(),
    preview: previewSchema.optional(),
    lastOutcome: z.enum(["published", "failed"]).optional(),
    activeTurn: leaseSchema.optional(),
  })
  .transform(({ activeTurn, lastOutcome, ...project }) => {
    const status: ProjectStatus = activeTurn
      ? activeTurn.expiresAt > Date.now()
        ? "working"
        : "failed"
      : (lastOutcome ?? (project.preview ? "published" : "not-started"));
    return { ...project, status };
  });
const turnOutcomeSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("published"),
    preview: previewSchema,
    githubCommit: z.object({ sha: previewSchema.shape.gitSha, url: z.url() }).optional(),
  }),
  z.object({ status: z.literal("failed"), error: z.string().min(1).max(16_000) }),
]);
const turnFields = {
  ownerId: ownerIdSchema,
  projectId: idSchema,
  id: idSchema,
  prompt: z.string().refine((value) => value.trim() !== "" && Buffer.byteLength(value) <= 16_000),
  startedAt: timestamp,
};
const runningTurnSchema = z.object({ ...turnFields, status: z.literal("running") });
const turnSchema = z.union([
  runningTurnSchema,
  turnOutcomeSchema.and(z.object({ ...turnFields, finishedAt: timestamp })),
]);
const eventHeaderSchema = z.object({
  index: z.int().nonnegative(),
  event: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
});
const eventDataSchema = z.object({ serverMs: z.int().nonnegative() }).catchall(z.json());

export type Project = z.infer<typeof projectSchema>;
export type Turn = z.infer<typeof turnSchema>;
type TurnOutcome = z.infer<typeof turnOutcomeSchema>;
type TurnEventInput = { index: number; event: string; data: unknown };
export type TurnEvent = z.infer<typeof eventHeaderSchema> & {
  data: z.infer<typeof eventDataSchema>;
};

function projectKey(ownerId: string, projectId: string) {
  return { ownerId: ownerIdSchema.parse(ownerId), id: idSchema.parse(projectId) };
}

function turnPartition(ownerId: string, projectId: string) {
  return `${ownerIdSchema.parse(ownerId)}#${idSchema.parse(projectId)}`;
}

function eventKey(turnId: string, index: number) {
  return `${turnId}#${String(index).padStart(16, "0")}`;
}

function eventPut(key: { pk: string; sk: string }, input: TurnEventInput) {
  const header = eventHeaderSchema.parse(input);
  const dataJson = JSON.stringify(eventDataSchema.parse(input.data));
  if (Buffer.byteLength(dataJson) > maxEventBytes)
    throw new RangeError("Turn event exceeds 256 KiB");
  return {
    Put: {
      TableName: turnsTable,
      Item: { ...key, sk: eventKey(key.sk, header.index), ...header, dataJson },
      ConditionExpression: "attribute_not_exists(sk)",
    },
  };
}

async function transact(items: NonNullable<TransactWriteCommandInput["TransactItems"]>) {
  const command = new TransactWriteCommand({
    TransactItems: items,
    ClientRequestToken: crypto.randomUUID(),
  });
  for (let attempt = 0; ; attempt++) {
    try {
      await db.send(command);
      return true;
    } catch (error) {
      if (!(error instanceof TransactionCanceledException)) throw error;
      if (error.CancellationReasons?.some(({ Code }) => Code === "ConditionalCheckFailed"))
        return false;
      if (
        attempt >= 3 ||
        !error.CancellationReasons?.some(({ Code }) => Code === "TransactionConflict")
      )
        throw error;
      // DynamoDB doesn't retry cancellation caused by an overlapping transaction.
      await new Promise((resolve) => setTimeout(resolve, 20 * 2 ** attempt));
    }
  }
}

export async function listProjects(ownerId: string, chatOnly = false): Promise<Project[]> {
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
      // Legacy rows contain preview URLs that the chat launcher no longer configures.
      if (chatOnly && item.localChat !== true && item.id !== process.env.DOABLE_LOCAL_SESSION_ID)
        continue;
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
      Key: projectKey(ownerId, projectId),
      ConsistentRead: true,
    }),
  );
  return Item ? projectSchema.parse(Item) : null;
}

export async function createProject(
  ownerId: string,
  input: { title: string; localChat?: true },
  id: string = crypto.randomUUID(),
): Promise<Project> {
  const now = new Date().toISOString();
  const item = {
    ownerId,
    id,
    title: input.title,
    createdAt: now,
    updatedAt: now,
  };
  const record = input.localChat ? { ...item, localChat: true } : item;
  const project = projectSchema.parse(record);
  await db.send(
    new PutCommand({
      TableName: projectsTable,
      Item: record,
      ConditionExpression: "attribute_not_exists(id)",
    }),
  );
  return project;
}

export async function setProjectRepository(
  ownerId: string,
  projectId: string,
  repository: string,
): Promise<Project | null> {
  try {
    const { Attributes } = await db.send(
      new UpdateCommand({
        TableName: projectsTable,
        Key: projectKey(ownerId, projectId),
        ConditionExpression: "attribute_exists(id)",
        UpdateExpression: "SET repository = :repository",
        ExpressionAttributeValues: { ":repository": repositorySchema.parse(repository) },
        ReturnValues: "ALL_NEW",
      }),
    );
    return projectSchema.parse(Attributes);
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return null;
    throw error;
  }
}

export async function listTurns(ownerId: string, projectId: string): Promise<Turn[]> {
  const turns: Turn[] = [];
  for await (const page of paginateQuery(
    { client: db },
    {
      TableName: turnsTable,
      KeyConditionExpression: "pk = :pk",
      FilterExpression: "attribute_exists(#status)",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":pk": turnPartition(ownerId, projectId) },
      ConsistentRead: true,
    },
  )) {
    turns.push(...(page.Items ?? []).map((item) => turnSchema.parse(item)));
  }
  return turns.sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
}

export async function getTurn(
  ownerId: string,
  projectId: string,
  turnId: string,
): Promise<Turn | null> {
  const { Item } = await db.send(
    new GetCommand({
      TableName: turnsTable,
      Key: { pk: turnPartition(ownerId, projectId), sk: idSchema.parse(turnId) },
      ConsistentRead: true,
    }),
  );
  return Item ? turnSchema.parse(Item) : null;
}

export async function listTurnEvents(
  ownerId: string,
  projectId: string,
  turnId: string,
  afterIndex = -1,
): Promise<TurnEvent[]> {
  const pk = turnPartition(ownerId, projectId);
  idSchema.parse(turnId);
  z.int().min(-1).parse(afterIndex);
  const events: TurnEvent[] = [];
  const query: QueryCommandInput = {
    TableName: turnsTable,
    KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
    ExpressionAttributeValues: { ":pk": pk, ":prefix": `${turnId}#` },
    ConsistentRead: true,
  };
  if (afterIndex >= 0) query.ExclusiveStartKey = { pk, sk: eventKey(turnId, afterIndex) };
  for await (const page of paginateQuery({ client: db }, query)) {
    for (const item of page.Items ?? []) {
      const header = eventHeaderSchema.parse(item);
      const payload: unknown = JSON.parse(z.string().parse(item.dataJson));
      events.push({ ...header, data: eventDataSchema.parse(payload) });
    }
  }
  return events;
}

export async function startTurn(
  ownerId: string,
  projectId: string,
  input: { id: string; prompt: string },
): Promise<Turn | null> {
  const key = projectKey(ownerId, projectId);
  const pk = turnPartition(ownerId, projectId);
  const { Item } = await db.send(
    new GetCommand({
      TableName: projectsTable,
      Key: key,
      ConsistentRead: true,
    }),
  );
  if (!Item) return null;

  const now = Date.now();
  const turn = runningTurnSchema.parse({
    ownerId,
    projectId,
    id: input.id,
    prompt: input.prompt,
    startedAt: new Date(now).toISOString(),
    status: "running",
  });
  const lease = leaseSchema.optional().parse(Item.activeTurn);
  if (lease && (lease.expiresAt > now || lease.id === turn.id)) return null;

  const leaseValues = {
    ":lease": { id: turn.id, expiresAt: now + turnLeaseMs },
    ":started": turn.startedAt,
  };
  const started = await transact([
    {
      Update: {
        TableName: projectsTable,
        Key: key,
        ConditionExpression: lease
          ? "activeTurn.id = :expired AND activeTurn.expiresAt <= :now"
          : "attribute_exists(id) AND attribute_not_exists(activeTurn)",
        UpdateExpression: "SET activeTurn = :lease, updatedAt = :started",
        ExpressionAttributeValues: lease
          ? { ...leaseValues, ":expired": lease.id, ":now": now }
          : leaseValues,
      },
    },
    {
      Put: {
        TableName: turnsTable,
        Item: { pk, sk: turn.id, ...turn, nextIndex: 0 },
        ConditionExpression: "attribute_not_exists(sk)",
      },
    },
    ...(lease
      ? [
          {
            Update: {
              TableName: turnsTable,
              Key: { pk, sk: lease.id },
              ConditionExpression: "#status = :running",
              UpdateExpression:
                "SET #status = :failed, finishedAt = :finished, #error = :error REMOVE nextIndex",
              ExpressionAttributeNames: { "#status": "status", "#error": "error" },
              ExpressionAttributeValues: {
                ":running": "running",
                ":failed": "failed",
                ":finished": turn.startedAt,
                ":error": "Turn was interrupted before it could finish.",
              },
            },
          },
        ]
      : []),
  ]);
  return started ? turn : null;
}

export async function appendTurnEvent(
  ownerId: string,
  projectId: string,
  turnId: string,
  event: TurnEventInput,
): Promise<boolean> {
  if (event.event === "published" || event.event === "failed")
    throw new Error("Use finishTurn for terminal events");
  const key = { pk: turnPartition(ownerId, projectId), sk: idSchema.parse(turnId) };
  return transact([
    {
      Update: {
        TableName: turnsTable,
        Key: key,
        ConditionExpression: "#status = :running AND nextIndex = :index",
        UpdateExpression: "SET nextIndex = nextIndex + :one",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: { ":running": "running", ":index": event.index, ":one": 1 },
      },
    },
    eventPut(key, event),
  ]);
}

export async function finishTurn(
  ownerId: string,
  projectId: string,
  turnId: string,
  result: TurnOutcome,
  event?: TurnEventInput,
): Promise<boolean> {
  const key = { pk: turnPartition(ownerId, projectId), sk: idSchema.parse(turnId) };
  const outcome = turnOutcomeSchema.parse(result);
  if (event && event.event !== outcome.status)
    throw new Error("Terminal event must match turn outcome");
  const finishedAt = new Date().toISOString();
  const revision = outcome.status === "published" ? outcome.preview : undefined;
  const projectValues = { ":turn": turnId, ":finished": finishedAt, ":outcome": outcome.status };
  const turnValues = {
    ":running": "running",
    ":status": outcome.status,
    ":finished": finishedAt,
    ":result": outcome.status === "published" ? outcome.preview : outcome.error,
  };
  const commit = outcome.status === "published" ? outcome.githubCommit : undefined;

  return transact([
    {
      Update: {
        TableName: projectsTable,
        Key: projectKey(ownerId, projectId),
        ConditionExpression: "activeTurn.id = :turn",
        UpdateExpression: `SET updatedAt = :finished, lastOutcome = :outcome${revision ? ", preview = :preview" : ""} REMOVE activeTurn`,
        ExpressionAttributeValues: revision
          ? { ...projectValues, ":preview": revision }
          : projectValues,
      },
    },
    {
      Update: {
        TableName: turnsTable,
        Key: key,
        ConditionExpression: `#status = :running${event ? " AND nextIndex = :index" : ""}`,
        UpdateExpression: `SET #status = :status, finishedAt = :finished, #result = :result${commit ? ", githubCommit = :commit" : ""} REMOVE nextIndex`,
        ExpressionAttributeNames: {
          "#status": "status",
          "#result": outcome.status === "published" ? "preview" : "error",
        },
        ExpressionAttributeValues: Object.assign(
          turnValues,
          event && { ":index": event.index },
          commit && { ":commit": commit },
        ),
      },
    },
    ...(event ? [eventPut(key, event)] : []),
  ]);
}
