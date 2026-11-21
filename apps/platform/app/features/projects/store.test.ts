import { expect, test } from "bun:test";

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";

import { createProject, getProject, listProjects } from "./store.server";

test.skipIf(process.env.DOABLE_TEST_DYNAMODB !== "1")(
  "lists new chat projects despite an older preview row and keeps other owners out",
  async () => {
    const table = process.env.DOABLE_PROJECTS_TABLE;
    if (
      !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(process.env.AWS_ENDPOINT_URL_DYNAMODB ?? "") ||
      process.env.AWS_ACCESS_KEY_ID !== "local" ||
      process.env.AWS_SECRET_ACCESS_KEY !== "local" ||
      process.env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS === "true" ||
      process.env.AWS_REGION !== "us-west-2" ||
      table !== "doable-local-projects"
    )
      throw new Error("Use the loopback DynamoDB Local endpoint and Doable local table");

    const ownerId = `smoke-${crypto.randomUUID()}`;
    const outsider = `smoke-${crypto.randomUUID()}`;
    const id = crypto.randomUUID();
    const legacyId = crypto.randomUUID();
    const client = new DynamoDBClient({});
    const db = DynamoDBDocumentClient.from(client);
    try {
      await db.send(
        new PutCommand({
          TableName: table,
          Item: { ownerId, id: legacyId, preview: { url: "http://127.0.0.1:3012/preview" } },
        }),
      );
      const project = await createProject(ownerId, { title: "Isolated local chat" }, id);
      expect(await listProjects(ownerId)).toEqual([project]);
      expect(await listProjects(outsider)).toEqual([]);
      expect(await getProject(outsider, id)).toBeNull();
    } finally {
      await Promise.all(
        [id, legacyId].map((projectId) =>
          db.send(new DeleteCommand({ TableName: table, Key: { ownerId, id: projectId } })),
        ),
      );
      client.destroy();
    }
  },
);
