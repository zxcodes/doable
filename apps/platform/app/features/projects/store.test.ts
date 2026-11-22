import { expect, test } from "bun:test";

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";

import {
  createProject,
  createRace,
  getProject,
  listProjects,
  listRace,
  readConnectionSecret,
  settleRace,
  writeConnectionSecret,
} from "./store.server";

const withoutDynamo = process.env.DOABLE_TEST_DYNAMODB !== "1";

/** Only the loopback DynamoDB Local endpoint and Doable's local table, never AWS. */
function localTable() {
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
  return table;
}

test.skipIf(withoutDynamo)(
  "lists new chat projects despite an older preview row and keeps other owners out",
  async () => {
    const table = localTable();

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
      await writeConnectionSecret(ownerId, "codex", "synthetic-encrypted-credential");
      const project = await createProject(
        ownerId,
        { title: "Isolated local chat", agent: "codex" },
        id,
      );
      expect(await listProjects(ownerId)).toEqual([project]);
      expect((await getProject(ownerId, id))?.agent).toBe("codex");
      expect(await readConnectionSecret(ownerId, "codex")).toBe("synthetic-encrypted-credential");
      expect(await readConnectionSecret(outsider, "codex")).toBeNull();
      await writeConnectionSecret(ownerId, "claude", "synthetic-encrypted-claude");
      expect(await readConnectionSecret(ownerId, "claude")).toBe("synthetic-encrypted-claude");
      expect(await readConnectionSecret(ownerId, "codex")).toBe("synthetic-encrypted-credential");
      expect(await readConnectionSecret(outsider, "claude")).toBeNull();
      expect(await listProjects(outsider)).toEqual([]);
      expect(await getProject(outsider, id)).toBeNull();
    } finally {
      await Promise.all(
        [id, legacyId, "connection:codex", "connection:claude"].map((projectId) =>
          db.send(new DeleteCommand({ TableName: table, Key: { ownerId, id: projectId } })),
        ),
      );
      client.destroy();
    }
  },
);

test.skipIf(withoutDynamo)(
  "a race is the owner's alone, keeping one archives the other, and it settles once",
  async () => {
    const table = localTable();
    const ownerId = `smoke-${crypto.randomUUID()}`;
    const outsider = `smoke-${crypto.randomUUID()}`;
    const ids = {
      raceId: crypto.randomUUID(),
      claude: crypto.randomUUID(),
      codex: crypto.randomUUID(),
    };
    const both = {
      raceId: crypto.randomUUID(),
      claude: crypto.randomUUID(),
      codex: crypto.randomUUID(),
    };
    const client = new DynamoDBClient({});
    const db = DynamoDBDocumentClient.from(client);
    try {
      await createRace(ownerId, { title: "Bakery pre-order" }, ids);
      const race = await listRace(ownerId, ids.raceId);
      expect(race?.claude).toMatchObject({ id: ids.claude, agent: "claude", raceSide: "claude" });
      expect(race?.codex).toMatchObject({ id: ids.codex, agent: "codex", raceSide: "codex" });
      // Another owner can neither read nor settle it.
      expect(await listRace(outsider, ids.raceId)).toBeNull();
      expect(await settleRace(outsider, ids.raceId, ids.claude)).toBeNull();
      expect(await getProject(outsider, ids.claude)).toBeNull();

      const settled = await settleRace(ownerId, ids.raceId, ids.claude);
      expect(settled?.archived?.id).toBe(ids.codex);
      const kept = await getProject(ownerId, ids.claude);
      expect(kept?.raceId).toBeUndefined();
      expect(kept?.raceSide).toBeUndefined();
      expect(kept?.archived).toBeUndefined();
      expect((await getProject(ownerId, ids.codex))?.archived).toBe(true);
      // The archived side is never listed; the kept one is a normal app.
      expect((await listProjects(ownerId)).map((project) => project.id)).toEqual([ids.claude]);
      // The race is gone, so a second settle (another tab) changes nothing.
      expect(await listRace(ownerId, ids.raceId)).toBeNull();
      expect(await settleRace(ownerId, ids.raceId, "both")).toBeNull();

      await createRace(ownerId, { title: "Keep both" }, both);
      expect((await settleRace(ownerId, both.raceId, "both"))?.archived).toBeNull();
      const listed = await listProjects(ownerId);
      expect(listed.map((project) => project.id).sort()).toEqual(
        [ids.claude, both.claude, both.codex].sort(),
      );
      expect(listed.every((project) => project.raceId === undefined)).toBe(true);
    } finally {
      await Promise.all(
        [ids.claude, ids.codex, both.claude, both.codex].map((projectId) =>
          db.send(new DeleteCommand({ TableName: table, Key: { ownerId, id: projectId } })),
        ),
      );
      client.destroy();
    }
  },
);
