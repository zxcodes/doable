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
  readDailyTurns,
  refundDailyTurn,
  settleRace,
  spendDailyAllowance,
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

test.skipIf(withoutDynamo)(
  "reviewer owners see only their own apps, connections and turn counts",
  async () => {
    const table = localTable();
    // Reviewer-shaped owner IDs beside a GitHub-shaped one; unique so a shared table stays clean.
    const run = crypto.randomUUID().slice(0, 8);
    const owner = `9${Date.now()}`;
    const [first, second] = [`reviewer-smoke-${run}-1`, `reviewer-smoke-${run}-2`];
    const ids = { owner: crypto.randomUUID(), first: crypto.randomUUID() };
    const race = {
      raceId: crypto.randomUUID(),
      claude: crypto.randomUUID(),
      codex: crypto.randomUUID(),
    };
    const day = "2000-01-01";
    const client = new DynamoDBClient({});
    const db = DynamoDBDocumentClient.from(client);
    try {
      await createProject(owner, { title: "Owner app" }, ids.owner);
      await createProject(first, { title: "Reviewer app" }, ids.first);
      await createRace(first, { title: "Reviewer race" }, race);
      await writeConnectionSecret(owner, "codex", "synthetic-owner-codex");

      // Each owner lists, reads and settles only their own apps.
      expect((await listProjects(owner)).map((project) => project.id)).toEqual([ids.owner]);
      expect((await listProjects(first)).map((project) => project.id).sort()).toEqual(
        [ids.first, race.claude, race.codex].sort(),
      );
      expect(await listProjects(second)).toEqual([]);
      for (const [reader, id] of [
        [first, ids.owner],
        [second, ids.first],
        [owner, ids.first],
        [second, race.codex],
      ] as const)
        expect(await getProject(reader, id)).toBeNull();
      expect(await listRace(second, race.raceId)).toBeNull();
      expect(await settleRace(second, race.raceId, "both")).toBeNull();
      expect(await settleRace(owner, race.raceId, race.claude)).toBeNull();
      // The owner's Codex credential is never a reviewer's row.
      expect(await readConnectionSecret(first, "codex")).toBeNull();
      expect(await readConnectionSecret(second, "codex")).toBeNull();

      // Turn counts are per owner and per day, stop at the limit, and never go below zero.
      expect(await readDailyTurns(first, day)).toBe(0);
      expect(await spendDailyAllowance(first, day, 2, "turns")).toBe(true);
      expect(await spendDailyAllowance(first, day, 2, "turns")).toBe(true);
      expect(await spendDailyAllowance(first, day, 2, "turns")).toBe(false);
      expect(await readDailyTurns(first, day)).toBe(2);
      expect(await readDailyTurns(second, day)).toBe(0);
      expect(await readDailyTurns(first, "2000-01-02")).toBe(0);
      await refundDailyTurn(first, day);
      expect(await readDailyTurns(first, day)).toBe(1);
      await refundDailyTurn(second, day);
      expect(await readDailyTurns(second, day)).toBe(0);
      // Concurrent sends cannot overspend.
      const spent = await Promise.all(
        Array.from({ length: 6 }, () => spendDailyAllowance(second, day, 3, "turns")),
      );
      expect(spent.filter(Boolean)).toHaveLength(3);
      expect(await readDailyTurns(second, day)).toBe(3);
      const created = await Promise.all(
        Array.from({ length: 6 }, () => spendDailyAllowance(second, day, 2, "apps")),
      );
      expect(created.filter(Boolean)).toHaveLength(2);
      expect(await readDailyTurns(second, day)).toBe(3);
      // The counter row is never listed as an app.
      expect((await listProjects(second)).length).toBe(0);
    } finally {
      const keys = [
        [owner, ids.owner],
        [owner, "connection:codex"],
        [first, ids.first],
        [first, race.claude],
        [first, race.codex],
        [first, `usage:turns:${day}`],
        [second, `usage:turns:${day}`],
        [second, `usage:apps:${day}`],
      ];
      await Promise.all(
        keys.map(([ownerId, id]) =>
          db.send(new DeleteCommand({ TableName: table, Key: { ownerId, id } })),
        ),
      );
      client.destroy();
    }
  },
);
