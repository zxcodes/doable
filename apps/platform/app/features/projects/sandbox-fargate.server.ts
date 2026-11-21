import { createHmac } from "node:crypto";

import {
  DescribeTasksCommand,
  ECSClient,
  ListTasksCommand,
  RegisterTaskDefinitionCommand,
  RunTaskCommand,
} from "@aws-sdk/client-ecs";
import { AccessPointAlreadyExists, CreateAccessPointCommand, EFSClient } from "@aws-sdk/client-efs";
import { z } from "zod";

import type { Sandbox, SandboxPhase } from "./sandbox.server";

const ecs = new ECSClient({});
const efs = new EFSClient({});
const config = z.object({
  DOABLE_ECS_CLUSTER: z.string().min(1),
  DOABLE_ECS_SUBNETS: z.string().regex(/^subnet-[a-f0-9]+(?:,subnet-[a-f0-9]+)*$/u),
  DOABLE_ECS_THREAD_SG: z.string().regex(/^sg-[a-f0-9]+$/u),
  DOABLE_ECS_THREAD_IMAGE: z.string().min(1),
  DOABLE_ECS_EXECUTION_ROLE: z.string().min(1),
  DOABLE_ECS_THREAD_ROLE: z.string().min(1),
  DOABLE_EFS_ID: z.string().regex(/^fs-[a-f0-9]+$/u),
  DOABLE_CLAUDE_SECRET_ARN: z.string().min(1),
  DOABLE_SANDBOX_SECRET: z.string().min(32),
  DOABLE_PREVIEW_SUFFIX: z.string().regex(/^[a-z0-9.-]+$/u),
  // Idle exit for thread tasks; the demo keeps them for an hour so reopening is instant.
  DOABLE_THREAD_IDLE_MS: z.coerce.number().int().positive().default(3_600_000),
});

/** RunTask marks thread tasks with this so the cap never counts the web task. */
const threadStartedBy = "doable-thread";
/**
 * The most thread tasks that run at once. Each is 1 vCPU / 2 GB ARM64 Fargate, about $0.04 an
 * hour, so a full cap of idle sandboxes costs about $0.20 an hour.
 */
const threadLimit = 5;
/** How long a start waits for the sandbox it retired to stop before giving up. */
const retireWaitMs = 45_000;
/** A sandbox used this recently may be about to receive its first message; it is never retired. */
const retireAfterIdleMs = 30_000;
export const sandboxBusyMessage =
  "Every sandbox is busy with another app. Try again when one finishes.";

/**
 * Every thread slot is taken. `busy`: no running sandbox could be retired (each has a turn, a
 * queued prompt or was just used); otherwise the start was speculative and did not make room.
 */
export class SandboxCapacityError extends Error {
  readonly busy: boolean;
  constructor(busy: boolean) {
    super(busy ? sandboxBusyMessage : "Every sandbox slot is taken");
    this.name = "SandboxCapacityError";
    this.busy = busy;
  }
}

/** What a running sandbox's private `GET /status` reports about how it is being used. */
const runtimeActivity = z.object({
  active: z.boolean(),
  queued: z.boolean(),
  empty: z.boolean(),
  idleMs: z.number().nonnegative(),
  viewers: z.int().nonnegative(),
});
export type RetireCandidate = z.infer<typeof runtimeActivity> & { arn: string; projectId: string };

/**
 * The running sandboxes a start may retire, best first. Never one with a turn running, a queued
 * prompt or recent use. Unclaimed warm sandboxes (empty journal) go first, then sandboxes no
 * page is watching (a watched one would start again as soon as its page reconnects), then the
 * one idle the longest.
 */
export function retirementOrder<T extends RetireCandidate>(candidates: T[]) {
  return candidates
    .filter((entry) => !entry.active && !entry.queued && entry.idleMs >= retireAfterIdleMs)
    .sort(
      (a, b) =>
        Number(b.empty) - Number(a.empty) ||
        Number(a.viewers > 0) - Number(b.viewers > 0) ||
        b.idleMs - a.idleMs,
    );
}

const threadFamily = /\/doable-thread-([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}):\d+$/u;

/** Read each running thread task's activity; a task that does not answer is not a candidate. */
async function retireCandidates(env: z.infer<typeof config>, arns: string[]) {
  const { tasks = [] } = await ecs.send(
    new DescribeTasksCommand({ cluster: env.DOABLE_ECS_CLUSTER, tasks: arns }),
  );
  const read = await Promise.all(
    tasks.map(async (task) => {
      const projectId = threadFamily.exec(task.taskDefinitionArn ?? "")?.[1];
      const sandbox = projectId ? fargateEndpoint(env, projectId, task) : null;
      if (!projectId || !sandbox || !task.taskArn || task.desiredStatus !== "RUNNING") return null;
      const response = await fetch(new URL("/status", sandbox.runtime), {
        headers: { authorization: `Bearer ${sandbox.authority}` },
        signal: AbortSignal.timeout(2500),
        redirect: "error",
      }).catch(() => null);
      if (!response?.ok) {
        await response?.body?.cancel();
        return null;
      }
      const activity = runtimeActivity.safeParse(await response.json().catch(() => null));
      if (!activity.success) return null;
      return { ...activity.data, arn: task.taskArn, projectId, sandbox };
    }),
  );
  return read.filter((entry) => entry !== null);
}

async function stopped(cluster: string, arn: string) {
  const deadline = Date.now() + retireWaitMs;
  while (Date.now() < deadline) {
    const { tasks } = await ecs.send(new DescribeTasksCommand({ cluster, tasks: [arn] }));
    const task = tasks?.[0];
    if (!task || task.desiredStatus === "STOPPED" || task.lastStatus === "STOPPED") return true;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

/**
 * Free `count` thread slots by asking the best idle sandboxes to exit (`POST /retire`; the
 * runtime refuses with 409 if a turn or prompt arrived meanwhile), waiting until ECS no longer
 * counts each one. Runs inside the admission chain, so two starts never retire for one slot.
 */
async function makeRoom(
  env: z.infer<typeof config>,
  arns: string[],
  count: number,
  onRetire: (projectId: string) => void,
) {
  const order = retirementOrder(await retireCandidates(env, arns));
  let freed = 0;
  for (const candidate of order) {
    if (freed >= count) break;
    const response = await fetch(new URL("/retire", candidate.sandbox.runtime), {
      method: "POST",
      headers: { authorization: `Bearer ${candidate.sandbox.authority}` },
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    }).catch(() => null);
    await response?.body?.cancel();
    if (response?.status !== 202) continue;
    console.info("Retired an idle sandbox to free a slot", candidate.projectId);
    onRetire(candidate.projectId);
    recentlyStarted.delete(`doable-thread-${candidate.projectId}`);
    if (!(await stopped(env.DOABLE_ECS_CLUSTER, candidate.arn)))
      throw new Error("The retired sandbox did not stop in time");
    freed++;
  }
  if (freed < count) throw new SandboxCapacityError(true);
}

// The demo runs one web process; serialize admission across different threads as well.
let admission = Promise.resolve();
const recentlyStarted = new Map<string, { arn: string; at: number }>();
// One registered revision per thread family and definition, for this web process.
const taskDefinitions = new Map<string, { key: string; arn: string }>();

async function accessPoint(fileSystemId: string, family: string) {
  try {
    const result = await efs.send(
      new CreateAccessPointCommand({
        ClientToken: family,
        FileSystemId: fileSystemId,
        PosixUser: { Uid: 1000, Gid: 1000 },
        RootDirectory: {
          Path: `/threads/${family}`,
          CreationInfo: { OwnerUid: 1000, OwnerGid: 1000, Permissions: "0700" },
        },
        Tags: [{ Key: "Name", Value: family }],
      }),
    );
    if (result.AccessPointId) return result.AccessPointId;
  } catch (error) {
    if (error instanceof AccessPointAlreadyExists && error.AccessPointId)
      return error.AccessPointId;
    throw error;
  }
  throw new Error("Workspace access point was not returned");
}

/**
 * How a start treats a full cap: a start for the owner retires the best idle sandbox
 * (`onRetire` hears which); a speculative one gives up without retiring anything.
 */
export type SandboxRoom = { makeRoom: boolean; onRetire: (projectId: string) => void };

async function ensureTask(
  env: z.infer<typeof config>,
  projectId: string,
  authority: string,
  room: SandboxRoom,
) {
  const cluster = env.DOABLE_ECS_CLUSTER;
  const family = `doable-thread-${projectId}`;
  const running = await ecs.send(
    new ListTasksCommand({ cluster, family, desiredStatus: "RUNNING" }),
  );
  const existing = running.taskArns?.[0];
  if (existing) return existing;
  if (recentlyStarted.size) {
    // ListTasks can lag RunTask, so keep a launch only while ECS still reports it alive. ECS
    // forgets stopped tasks after about an hour; a missing task is gone too.
    const result = await ecs.send(
      new DescribeTasksCommand({
        cluster,
        tasks: Array.from(recentlyStarted.values(), ({ arn }) => arn),
      }),
    );
    const tasks = new Map(result.tasks?.map((task) => [task.taskArn, task]));
    for (const [name, { arn, at }] of recentlyStarted) {
      const task = tasks.get(arn);
      // A task launched moments ago may not be visible to DescribeTasks yet either.
      const missing = !task && Date.now() - at > 60_000;
      if (missing || task?.desiredStatus === "STOPPED" || task?.lastStatus === "STOPPED")
        recentlyStarted.delete(name);
    }
    const recent = recentlyStarted.get(family);
    if (recent) return recent.arn;
  }
  const threads = await ecs.send(
    new ListTasksCommand({
      cluster,
      desiredStatus: "RUNNING",
      startedBy: threadStartedBy,
      maxResults: 100,
    }),
  );
  const known = new Set([
    ...(threads.taskArns ?? []),
    ...Array.from(recentlyStarted.values(), ({ arn }) => arn),
  ]);
  if (known.size >= threadLimit) {
    if (!room.makeRoom) throw new SandboxCapacityError(false);
    await makeRoom(env, [...known], known.size - threadLimit + 1, room.onRetire);
  }

  const taskDefinition = await threadTaskDefinition(env, family);
  const result = await ecs.send(
    new RunTaskCommand({
      cluster,
      taskDefinition,
      launchType: "FARGATE",
      platformVersion: "1.4.0",
      count: 1,
      clientToken: crypto.randomUUID(),
      startedBy: threadStartedBy,
      networkConfiguration: {
        awsvpcConfiguration: {
          subnets: env.DOABLE_ECS_SUBNETS.split(","),
          securityGroups: [env.DOABLE_ECS_THREAD_SG],
          assignPublicIp: "ENABLED",
        },
      },
      overrides: {
        containerOverrides: [
          {
            name: "chat",
            environment: [
              { name: "DOABLE_CHAT_AUTHORITY", value: authority },
              { name: "DOABLE_IDLE_MS", value: String(env.DOABLE_THREAD_IDLE_MS) },
            ],
          },
        ],
      },
    }),
  );
  const arn = result.tasks?.[0]?.taskArn;
  if (!arn) throw new Error("Thread task did not launch");
  recentlyStarted.set(family, { arn, at: Date.now() });
  return arn;
}

async function threadTaskDefinition(env: z.infer<typeof config>, family: string) {
  const ap = await accessPoint(env.DOABLE_EFS_ID, family);
  // Registering identical content still adds a revision, so register once per definition.
  const key = JSON.stringify([ap, env.DOABLE_ECS_THREAD_IMAGE, env.DOABLE_CLAUDE_SECRET_ARN]);
  const cached = taskDefinitions.get(family);
  if (cached?.key === key) return cached.arn;
  const { taskDefinition } = await ecs.send(
    new RegisterTaskDefinitionCommand({
      family,
      requiresCompatibilities: ["FARGATE"],
      networkMode: "awsvpc",
      cpu: "1024",
      memory: "2048",
      runtimePlatform: { cpuArchitecture: "ARM64", operatingSystemFamily: "LINUX" },
      executionRoleArn: env.DOABLE_ECS_EXECUTION_ROLE,
      taskRoleArn: env.DOABLE_ECS_THREAD_ROLE,
      volumes: [
        {
          name: "workspace",
          efsVolumeConfiguration: {
            fileSystemId: env.DOABLE_EFS_ID,
            transitEncryption: "ENABLED",
            authorizationConfig: { accessPointId: ap, iam: "ENABLED" },
          },
        },
      ],
      containerDefinitions: [
        {
          name: "chat",
          image: env.DOABLE_ECS_THREAD_IMAGE,
          essential: true,
          mountPoints: [{ sourceVolume: "workspace", containerPath: "/mnt/workspace" }],
          portMappings: [{ containerPort: 8080 }, { containerPort: 5173 }],
          secrets: [{ name: "CLAUDE_CODE_OAUTH_TOKEN", valueFrom: env.DOABLE_CLAUDE_SECRET_ARN }],
          logConfiguration: {
            logDriver: "awslogs",
            options: {
              "awslogs-group": "/doable/thread",
              "awslogs-region": "us-west-2",
              "awslogs-stream-prefix": "chat",
            },
          },
        },
      ],
    }),
  );
  if (!taskDefinition?.taskDefinitionArn)
    throw new Error("Thread task definition was not returned");
  taskDefinitions.set(family, { key, arn: taskDefinition.taskDefinitionArn });
  return taskDefinition.taskDefinitionArn;
}

/**
 * The starting phase an ECS task's `lastStatus` stands for. No task yet, or `PROVISIONING`
 * (capacity and the network interface), is reserving; `PENDING` and `ACTIVATING` pull the image
 * and start the container; `RUNNING` waits for the runtime's `/ping`.
 */
export function fargatePhase(lastStatus: string | undefined): SandboxPhase {
  if (lastStatus === "PENDING" || lastStatus === "ACTIVATING") return "loading";
  if (lastStatus === "RUNNING") return "starting";
  return "reserving";
}

export async function startFargateSandbox(
  projectId: string,
  onPhase: (phase: SandboxPhase) => void,
  room: SandboxRoom,
): Promise<Sandbox> {
  const env = config.parse(process.env);
  const authority = createHmac("sha256", env.DOABLE_SANDBOX_SECRET)
    .update(`runtime:${projectId}`)
    .digest("hex");
  const launch = admission.then(() => ensureTask(env, projectId, authority, room));
  admission = launch.then(
    () => undefined,
    () => undefined,
  );
  const arn = await launch;
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const { tasks } = await ecs.send(
      new DescribeTasksCommand({ cluster: env.DOABLE_ECS_CLUSTER, tasks: [arn] }),
    );
    const task = tasks?.[0];
    onPhase(fargatePhase(task?.lastStatus));
    if (task?.lastStatus === "STOPPED")
      throw new Error(
        `Thread task stopped before becoming ready: ${task.stoppedReason ?? task.stopCode ?? "no ECS reason"}`,
      );
    const endpoint = fargateEndpoint(env, projectId, task);
    if (endpoint) return endpoint;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("Thread task has not started yet");
}

function fargateEndpoint(
  env: z.infer<typeof config>,
  projectId: string,
  task?: import("@aws-sdk/client-ecs").Task,
): Sandbox | null {
  const address = task?.attachments
    ?.find((entry) => entry.type === "ElasticNetworkInterface")
    ?.details?.find((entry) => entry.name === "privateIPv4Address")?.value;
  if (task?.lastStatus !== "RUNNING" || !address) return null;
  const authority = createHmac("sha256", env.DOABLE_SANDBOX_SECRET)
    .update(`runtime:${projectId}`)
    .digest("hex");
  const expires = Math.floor(Date.now() / 1000) + 600;
  const signature = createHmac("sha256", env.DOABLE_SANDBOX_SECRET)
    .update(`preview:${projectId}:${expires}`)
    .digest("hex");
  return {
    runtime: new URL(`http://${z.ipv4().parse(address)}:8080`),
    authority,
    previewOrigin: `https://${projectId}.${env.DOABLE_PREVIEW_SUFFIX}/?_doable=${expires}.${signature}`,
  };
}

export async function findFargateSandbox(projectId: string): Promise<Sandbox | null> {
  const env = config.parse(process.env);
  const cluster = env.DOABLE_ECS_CLUSTER;
  const family = `doable-thread-${projectId}`;
  const result = await ecs.send(
    new ListTasksCommand({ cluster, family, desiredStatus: "RUNNING" }),
  );
  const arn = result.taskArns?.[0];
  if (!arn) return null;
  const { tasks } = await ecs.send(new DescribeTasksCommand({ cluster, tasks: [arn] }));
  return fargateEndpoint(env, projectId, tasks?.[0]);
}
