import { expect, test } from "bun:test";

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  paginateQuery,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";

import { relayTurn } from "./relay.server";
import {
  appendTurnEvent,
  createProject,
  finishTurn,
  getProject,
  getTurn,
  listProjects,
  listTurnEvents,
  listTurns,
  setProjectRepository,
  startTurn,
} from "./store.server";

// Run only against DynamoDB Local. Every write uses a fresh owner/project.
test.skipIf(process.env.DOABLE_TEST_DYNAMODB !== "1")(
  "isolates projects and replays ordered turns without losing the latest published preview",
  async () => {
    if (
      !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(process.env.AWS_ENDPOINT_URL_DYNAMODB ?? "") ||
      process.env.AWS_ACCESS_KEY_ID !== "local" ||
      process.env.AWS_SECRET_ACCESS_KEY !== "local" ||
      process.env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS === "true" ||
      process.env.AWS_REGION !== "us-west-2" ||
      process.env.DOABLE_PROJECTS_TABLE !== "doable-local-projects" ||
      process.env.DOABLE_TURNS_TABLE !== "doable-local-turns"
    )
      throw new Error("Use the loopback DynamoDB Local endpoint and Doable local tables");

    const client = new DynamoDBClient({});
    const db = DynamoDBDocumentClient.from(client);
    const owner = `smoke-${crypto.randomUUID()}`;
    const outsider = `smoke-${crypto.randomUUID()}`;
    const project = await createProject(owner, { title: "Isolated DynamoDB smoke project" });
    const pk = `${owner}#${project.id}`;

    try {
      expect(project.status).toBe("not-started");
      expect(await listProjects(owner)).toEqual([project]);
      expect(await listProjects(outsider)).toEqual([]);
      expect(await getProject(outsider, project.id)).toBeNull();
      expect(await setProjectRepository(outsider, project.id, "fixture/preview")).toBeNull();
      expect(await setProjectRepository(owner, project.id, "fixture/preview")).toMatchObject({
        repository: "fixture/preview",
      });

      const requests = [0, 1, 2].map((i) => ({
        id: crypto.randomUUID(),
        prompt: `Candidate ${i}`,
      }));
      expect(
        await startTurn(outsider, project.id, { id: crypto.randomUUID(), prompt: "Foreign turn" }),
      ).toBeNull();
      const results = await Promise.all(
        requests.map((request) => startTurn(owner, project.id, request)),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
      const turn = results.find((candidate) => candidate !== null);
      if (!turn) throw new Error("No concurrent start won");
      expect((await getProject(owner, project.id))?.status).toBe("working");
      expect(await listTurns(owner, project.id)).toEqual([turn]);
      expect(await getTurn(outsider, project.id, turn.id)).toBeNull();
      expect(await listTurns(outsider, project.id)).toEqual([]);

      const frame = {
        event: "claude",
        data: { serverMs: 37, frame: { text: "é".repeat(110_000) } },
      };
      expect(await appendTurnEvent(outsider, project.id, turn.id, { ...frame, index: 0 })).toBe(
        false,
      );
      expect(await appendTurnEvent(owner, project.id, turn.id, { ...frame, index: 1 })).toBe(false);
      const oversized = await appendTurnEvent(owner, project.id, turn.id, {
        ...frame,
        index: 0,
        data: { serverMs: 37, frame: { text: "é".repeat(132_000) } },
      }).then(
        () => false,
        (error) => error instanceof RangeError,
      );
      expect(oversized).toBe(true);
      // Five 220 KB frames force the reader beyond DynamoDB's 1 MB query page.
      for (let index = 0; index < 5; index++) {
        expect(await appendTurnEvent(owner, project.id, turn.id, { ...frame, index })).toBe(true);
      }
      expect(await appendTurnEvent(owner, project.id, turn.id, { ...frame, index: 2 })).toBe(false);
      expect(await listTurnEvents(outsider, project.id, turn.id)).toEqual([]);
      const replay = await listTurnEvents(owner, project.id, turn.id);
      expect(replay.map(({ index }) => index)).toEqual([0, 1, 2, 3, 4]);
      expect(replay[4]).toEqual({ ...frame, index: 4 });

      const preview = {
        url: "https://preview.example.com/fixture",
        revisionId: crypto.randomUUID(),
        gitSha: "a".repeat(40),
        buildMs: 71,
      };
      const published = { status: "published", preview } as const;
      const terminal = { index: 5, event: "published", data: { ...preview, serverMs: 96 } };
      expect(
        await finishTurn(owner, project.id, turn.id, published, { ...terminal, index: 6 }),
      ).toBe(false);
      expect((await getProject(owner, project.id))?.preview).toBeUndefined();
      expect(await finishTurn(owner, project.id, turn.id, published, terminal)).toBe(true);
      expect(await finishTurn(owner, project.id, turn.id, published, terminal)).toBe(false);
      expect((await getProject(owner, project.id))?.status).toBe("published");
      expect(await listTurnEvents(owner, project.id, turn.id, 4)).toEqual([terminal]);
      expect(await getTurn(owner, project.id, turn.id)).toMatchObject(published);
      expect(await startTurn(owner, project.id, turn)).toBeNull();

      const interrupted = { id: crypto.randomUUID(), prompt: "Interrupted" };
      expect(await startTurn(owner, project.id, interrupted)).not.toBeNull();
      // Expire only this fixture's lock to exercise the production takeover path without waiting 16 minutes.
      await db.send(
        new UpdateCommand({
          TableName: process.env.DOABLE_PROJECTS_TABLE,
          Key: { ownerId: owner, id: project.id },
          ConditionExpression: "activeTurn.id = :id",
          UpdateExpression: "SET activeTurn.expiresAt = :past",
          ExpressionAttributeValues: { ":past": Date.now() - 1, ":id": interrupted.id },
        }),
      );
      const failed = { id: crypto.randomUUID(), prompt: "Fails normally" };
      expect(await startTurn(owner, project.id, failed)).not.toBeNull();
      expect(await getTurn(owner, project.id, interrupted.id)).toMatchObject({ status: "failed" });
      expect(
        await appendTurnEvent(owner, project.id, interrupted.id, {
          index: 0,
          event: "accepted",
          data: { serverMs: 0 },
        }),
      ).toBe(false);
      expect(await finishTurn(owner, project.id, interrupted.id, published)).toBe(false);
      const failure = { index: 0, event: "failed", data: { serverMs: 147, error: "Build failed" } };
      expect(
        await finishTurn(
          owner,
          project.id,
          failed.id,
          { status: "failed", error: "Build failed" },
          failure,
        ),
      ).toBe(true);
      expect(await listTurnEvents(owner, project.id, failed.id)).toEqual([failure]);
      expect(await getTurn(owner, project.id, failed.id)).toMatchObject({
        status: "failed",
        error: "Build failed",
      });
      expect(await getProject(owner, project.id)).toMatchObject({ status: "failed", preview });

      const next = await startTurn(owner, project.id, {
        id: crypto.randomUUID(),
        prompt: "Disconnect after acceptance",
      });
      if (!next) throw new Error("Relay fixture could not start");
      const encoder = new TextEncoder();
      let upstream: ReadableStreamDefaultController<Uint8Array> | undefined;
      const source = new ReadableStream<Uint8Array>({
        start(controller) {
          upstream = controller;
          controller.enqueue(
            encoder.encode('event: accepted\ndata: {"serverMs":0,"bootId":"fixture"}\n\n'),
          );
        },
      });
      const revision = { ...preview, revisionId: crypto.randomUUID() };
      let publishedExport: string | undefined;
      const response = relayTurn({
        turn: next,
        appOrigin: "https://doable.example.com",
        openRuntime: () => Promise.resolve(source),
        onPublished: ({ exportKey }) => {
          publishedExport = exportKey;
          return Promise.resolve();
        },
      });
      expect(response.headers.get("x-doable-turn-id")).toBe(next.id);
      const reader = response.body?.getReader();
      if (!reader || !upstream) throw new Error("Expected a streaming relay");
      const accepted = await reader.read();
      expect(new TextDecoder().decode(accepted.value)).toContain("id: 0\nevent: accepted");
      expect(await listTurnEvents(owner, project.id, next.id)).toMatchObject([
        { index: 0, event: "accepted" },
      ]);
      const disconnected = reader.cancel();
      const remaining = encoder.encode(
        `event: claude\ndata: {"serverMs":37,"frame":{"text":"café"}}\n\nevent: published\ndata: ${JSON.stringify({ ...revision, serverMs: 96, exportKey: "commits/fixture", gitTreeSha: "b".repeat(40) })}\n\n`,
      );
      const split = remaining.indexOf(0xc3) + 1;
      upstream.enqueue(remaining.slice(0, split));
      upstream.enqueue(remaining.slice(split));
      upstream.close();
      await disconnected;
      expect(await listTurnEvents(owner, project.id, next.id, 0)).toMatchObject([
        { index: 1, event: "claude", data: { frame: { text: "café" } } },
        { index: 2, event: "published" },
      ]);
      expect((await getProject(owner, project.id))?.preview).toEqual(revision);
      expect(publishedExport).toBe("commits/fixture");

      const truncated = await startTurn(owner, project.id, {
        id: crypto.randomUUID(),
        prompt: "Missing terminal",
      });
      if (!truncated) throw new Error("Truncated relay fixture could not start");
      const truncatedResponse = relayTurn({
        turn: truncated,
        appOrigin: "https://doable.example.com",
        openRuntime: () =>
          Promise.resolve(new ReadableStream({ start: (controller) => controller.close() })),
      });
      expect(await truncatedResponse.text()).toContain("id: 0\nevent: failed");
      expect(await getTurn(owner, project.id, truncated.id)).toMatchObject({ status: "failed" });
      expect((await getProject(owner, project.id))?.preview).toEqual(revision);
    } finally {
      for await (const page of paginateQuery(
        { client: db },
        {
          TableName: process.env.DOABLE_TURNS_TABLE,
          KeyConditionExpression: "pk = :pk",
          ExpressionAttributeValues: { ":pk": pk },
          ProjectionExpression: "sk",
          ConsistentRead: true,
        },
      )) {
        await Promise.all(
          (page.Items ?? []).map(({ sk }) =>
            db.send(
              new DeleteCommand({ TableName: process.env.DOABLE_TURNS_TABLE, Key: { pk, sk } }),
            ),
          ),
        );
      }
      await db.send(
        new DeleteCommand({
          TableName: process.env.DOABLE_PROJECTS_TABLE,
          Key: { ownerId: owner, id: project.id },
        }),
      );
      client.destroy();
    }
  },
  60_000,
);
