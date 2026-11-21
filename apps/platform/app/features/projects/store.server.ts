import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  paginateQuery,
  PutCommand,
} from "@aws-sdk/lib-dynamodb";
import { z } from "zod";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const projectsTable = process.env.DOABLE_PROJECTS_TABLE ?? "doable-projects";
const ownerIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const idSchema = z.uuid();
const timestamp = z.iso.datetime({ precision: 3 });
const projectSchema = z
  .object({
    ownerId: ownerIdSchema,
    id: idSchema,
    title: z.string().trim().min(1).max(200),
    createdAt: timestamp,
    updatedAt: timestamp,
    localChat: z.literal(true).optional(),
    repository: z
      .string()
      .max(256)
      .regex(/^[\w.-]+\/[\w.-]+$/)
      .optional(),
  })
  .transform((project) => ({ ...project, status: "not-started" as const }));

type Project = z.infer<typeof projectSchema>;

export async function listProjects(ownerId: string): Promise<Project[]> {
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

export async function createProject(ownerId: string, input: { title: string }, id: string) {
  const now = new Date().toISOString();
  const item = { ownerId, id, title: input.title, localChat: true, createdAt: now, updatedAt: now };
  const project = projectSchema.parse(item);
  await db.send(
    new PutCommand({
      TableName: projectsTable,
      Item: item,
      ConditionExpression: "attribute_not_exists(id)",
    }),
  );
  return project;
}
