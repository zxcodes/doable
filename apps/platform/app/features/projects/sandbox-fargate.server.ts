import { createHash, createHmac } from "node:crypto";

import {
  DescribeTasksCommand,
  ECSClient,
  ListTasksCommand,
  RegisterTaskDefinitionCommand,
  RunTaskCommand,
  StopTaskCommand,
} from "@aws-sdk/client-ecs";
import { AccessPointAlreadyExists, CreateAccessPointCommand, EFSClient } from "@aws-sdk/client-efs";
import { z } from "zod";

import {
  reviewerForOwner,
  reviewerMode,
  ReviewerClaudeError,
  sandboxClaudeSource,
} from "../auth/reviewers.server";
import {
  noteUnanswered,
  rollAction,
  roomPlan,
  runtimeActivity,
  runtimeOutdated,
  stopAfterRetire,
  type RoomStep,
  type ThreadRead,
  type ThreadTask,
  type UnansweredStreak,
} from "./sandbox-admission.server";
import type { Sandbox, SandboxPhase } from "./sandbox.server";
import { readReviewerSlot, writeReviewerSlot } from "./store.server";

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
const reviewerGroupPrefix = "doable-reviewer-";
/** How long a start waits for the sandbox it retired to stop before giving up. */
const retireWaitMs = 45_000;
/**
 * How long a replacement waits for the old container to exit. The runtime exits promptly on
 * SIGTERM; ECS sends SIGKILL after its 30 s stop timeout.
 */
const exitWaitMs = 40_000;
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

const threadFamily = /\/doable-thread-([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}):\d+$/u;
type Env = z.infer<typeof config>;

/**
 * Projects this web just created or claimed (a warm id) whose first message is still on its way.
 * Their sandbox has an empty journal and looks like an unclaimed warm start, so admission never
 * retires it until the message is delivered or the hold lapses.
 */
const opening = new Map<string, number>();
const openingHoldMs = 5 * 60_000;

/** Hold a new project's sandbox until its opening message is delivered (or five minutes pass). */
export function holdOpeningSandbox(projectId: string) {
  opening.set(projectId, Date.now() + openingHoldMs);
}

/** The opening message reached the runtime; its own activity protects it from here. */
export function releaseOpeningSandbox(projectId: string) {
  opening.delete(projectId);
}

function isOpening(projectId: string) {
  const until = opening.get(projectId);
  if (until !== undefined && until <= Date.now()) opening.delete(projectId);
  return until !== undefined && until > Date.now();
}

/**
 * Each runtime's current run of failed reads, by its address. Any answer ends it, including the
 * sidebar's status reads (`noteSandboxAnswered`), so only a runtime that stays silent across
 * reads minutes apart ever counts as dead.
 */
const unanswered = new Map<string, UnansweredStreak>();

/** A runtime answered `/status`: it is not dead, whatever earlier reads saw. */
export function noteSandboxAnswered(sandbox: Sandbox) {
  unanswered.delete(sandbox.runtime.host);
}

/** `/ping` never runs Git, so a runtime busy with a build still answers it quickly. */
async function pings(sandbox: Sandbox) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const ok = await fetch(new URL("/ping", sandbox.runtime), {
      signal: AbortSignal.timeout(1500),
      redirect: "error",
    })
      .then(async (response) => {
        await response.body?.cancel();
        return response.ok;
      })
      .catch(() => false);
    if (ok) return true;
  }
  return false;
}

const rawTurnStatus = z.object({ status: z.string().max(32) });

/** Read one running task's `/status`; a failure counts as unanswered only if `/ping` fails too. */
async function readThread(sandbox: Sandbox): Promise<ThreadRead> {
  const host = sandbox.runtime.host;
  const response = await fetch(new URL("/status", sandbox.runtime), {
    headers: { authorization: `Bearer ${sandbox.authority}` },
    signal: AbortSignal.timeout(2500),
    redirect: "error",
  }).catch(() => null);
  if (!response?.ok) {
    await response?.body?.cancel();
    if (await pings(sandbox)) return { kind: "slow" };
    const now = Date.now();
    const streak = noteUnanswered(unanswered.get(host), now);
    unanswered.set(host, streak);
    return { kind: "unanswered", forMs: now - streak.since };
  }
  unanswered.delete(host);
  const body: unknown = await response.json().catch(() => null);
  const activity = runtimeActivity.safeParse(body);
  if (activity.success) return { kind: "known", activity: activity.data };
  return { kind: "unknown", status: rawTurnStatus.safeParse(body).data?.status };
}

type ThreadTaskRead = { task: ThreadTask; sandbox: Sandbox };

/** Every running thread task Doable started, with what its runtime reports. */
async function readThreadTasks(env: Env, arns: string[]): Promise<ThreadTaskRead[]> {
  const { tasks = [] } = await ecs.send(
    new DescribeTasksCommand({ cluster: env.DOABLE_ECS_CLUSTER, tasks: arns }),
  );
  // Forget streaks of runtimes long gone.
  for (const [host, streak] of unanswered)
    if (Date.now() - streak.last > 10 * 60_000) unanswered.delete(host);
  const read = await Promise.all(
    tasks.map(async (task) => {
      const projectId = threadFamily.exec(task.taskDefinitionArn ?? "")?.[1];
      const sandbox = projectId ? fargateEndpoint(env, projectId, task) : null;
      if (
        !projectId ||
        !sandbox ||
        !task.taskArn ||
        task.desiredStatus !== "RUNNING" ||
        task.startedBy !== threadStartedBy
      )
        return null;
      return {
        task: {
          arn: task.taskArn,
          projectId,
          opening: isOpening(projectId),
          read: await readThread(sandbox),
        },
        sandbox,
      };
    }),
  );
  return read.filter((entry) => entry !== null);
}

/**
 * Wait until ECS reports the task stopped: `desiredStatus` is enough to free a slot elsewhere
 * (`exited: false`); a replacement for the same project waits for the container itself to exit
 * (`exited: true`), so two runtimes never write one workspace.
 */
async function stopped(cluster: string, arn: string, exited: boolean) {
  const deadline = Date.now() + (exited ? exitWaitMs : retireWaitMs);
  while (Date.now() < deadline) {
    const { tasks } = await ecs.send(new DescribeTasksCommand({ cluster, tasks: [arn] }));
    const task = tasks?.[0];
    // The runtime has exited once its chat container stops; ECS then deprovisions the network
    // interface before the task itself reads STOPPED, which a replacement need not wait for.
    const containerExited = task?.containers?.some(
      (container) => container.name === "chat" && container.lastStatus === "STOPPED",
    );
    if (
      !task ||
      task.lastStatus === "STOPPED" ||
      task.lastStatus === "DEPROVISIONING" ||
      containerExited ||
      (!exited && task.desiredStatus === "STOPPED")
    )
      return true;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

/**
 * Carry out one step of `roomPlan` (or a roll) and wait until ECS no longer counts the task.
 * True once its slot is free; false when the runtime refused, did not answer, or the stop failed.
 */
async function freeSlot(
  env: Env,
  { task, action, reason }: RoomStep,
  sandbox: Sandbox,
  onRetire: (projectId: string) => void,
  exited = false,
) {
  let status: number | undefined;
  if (action !== "stop") {
    const response = await fetch(new URL("/retire", sandbox.runtime), {
      method: "POST",
      headers: { authorization: `Bearer ${sandbox.authority}` },
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    }).catch(() => null);
    await response?.body?.cancel();
    status = response?.status;
    // 409: a turn, prompt or upload arrived meanwhile; a timeout may be a busy runtime too.
    if (status !== 202 && (action === "retire" || !stopAfterRetire(status, task.read)))
      return false;
  }
  if (status !== 202) {
    try {
      await ecs.send(
        new StopTaskCommand({ cluster: env.DOABLE_ECS_CLUSTER, task: task.arn, reason }),
      );
    } catch (error) {
      console.error("Could not stop a thread task", task.projectId, reason, error);
      return false;
    }
  }
  console.info(status === 202 ? "Retired a sandbox" : "Stopped a sandbox", task.projectId, reason);
  onRetire(task.projectId);
  unanswered.delete(sandbox.runtime.host);
  recentlyStarted.delete(`doable-thread-${task.projectId}`);
  if (!(await stopped(env.DOABLE_ECS_CLUSTER, task.arn, exited)))
    throw new Error("The retired sandbox did not stop in time");
  return true;
}

/**
 * Free `count` thread slots following `roomPlan`: retire idle sandboxes (the runtime refuses
 * with 409 if a turn or prompt arrived meanwhile), and stop dead or hung ones with ECS only when
 * nothing else frees enough. Runs inside the admission chain, so two starts never take one slot.
 */
async function makeRoom(
  env: Env,
  arns: string[],
  count: number,
  onRetire: (projectId: string) => void,
) {
  const reads = await readThreadTasks(env, arns);
  const endpoints = new Map(reads.map(({ task, sandbox }) => [task.arn, sandbox]));
  let freed = 0;
  for (const step of roomPlan(reads.map(({ task }) => task))) {
    if (freed >= count) break;
    const sandbox = endpoints.get(step.task.arn);
    if (sandbox && (await freeSlot(env, step, sandbox, onRetire))) freed++;
  }
  if (freed < count) throw new SandboxCapacityError(true);
}

/** When this web process started: it only rolls sandboxes started before it (`runtimeOutdated`). */
const webBootedAt = new Date();

/**
 * After a release, replace this project's sandbox when it still runs an older image and could
 * be retired now. True once the old container has exited and a fresh task should start.
 */
async function rollOutdated(
  env: Env,
  projectId: string,
  arn: string,
  onRetire: (projectId: string) => void,
) {
  const { tasks } = await ecs.send(
    new DescribeTasksCommand({ cluster: env.DOABLE_ECS_CLUSTER, tasks: [arn] }),
  );
  const task = tasks?.[0];
  const image = task?.containers?.find((container) => container.name === "chat")?.image;
  if (
    !task ||
    task.startedBy !== threadStartedBy ||
    !runtimeOutdated({ image, startedAt: task.startedAt }, env.DOABLE_ECS_THREAD_IMAGE, webBootedAt)
  )
    return false;
  const sandbox = fargateEndpoint(env, projectId, task);
  if (!sandbox) return false;
  const read = await readThread(sandbox);
  const action = rollAction(read, isOpening(projectId));
  // Both strings, so a release can confirm the task's image and the configured one compare.
  console.info("Sandbox runs an older image", projectId, {
    task: image,
    current: env.DOABLE_ECS_THREAD_IMAGE,
    roll: action !== null,
  });
  if (!action) return false;
  const step = {
    task: { arn, projectId, opening: false, read },
    action,
    reason: "Doable: old runtime",
  };
  return freeSlot(env, step, sandbox, onRetire, true);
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
  env: Env,
  projectId: string,
  authority: string,
  room: SandboxRoom,
  group: string | undefined,
  ownerId: string,
) {
  const cluster = env.DOABLE_ECS_CLUSTER;
  const family = `doable-thread-${projectId}`;
  const running = await ecs.send(
    new ListTasksCommand({ cluster, family, desiredStatus: "RUNNING" }),
  );
  const existing = running.taskArns?.[0];
  if (existing && group) {
    const { tasks } = await ecs.send(new DescribeTasksCommand({ cluster, tasks: [existing] }));
    if (tasks?.[0]?.group !== group) throw new ReviewerClaudeError();
  }
  if (existing && !(await rollOutdated(env, projectId, existing, room.onRetire))) return existing;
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
      startedBy: threadStartedBy,
      maxResults: 100,
    }),
  );
  const known = new Set([
    ...(threads.taskArns ?? []),
    ...Array.from(recentlyStarted.values(), ({ arn }) => arn),
  ]);
  const limit = reviewerMode() ? 10 : threadLimit;
  if (known.size >= limit) {
    // Each of the five reviewers has one durable slot; none may evict an owner's task.
    if (group) throw new SandboxCapacityError(true);
    if (!room.makeRoom) throw new SandboxCapacityError(false);
    await makeRoom(env, [...known], known.size - limit + 1, room.onRetire);
  }

  const taskDefinition = await threadTaskDefinition(env, family);
  const launch = crypto.randomUUID();
  const at = Date.now();
  if (group) {
    const previous = await readReviewerSlot(ownerId);
    if (previous) {
      // An ambiguous RunTask outcome holds its slot for operator reconciliation. Do not
      // release a pending launch merely because another web process cannot see it yet.
      if (!previous.task) throw new SandboxCapacityError(true);
      const { tasks, failures } = await ecs.send(
        new DescribeTasksCommand({ cluster, tasks: [previous.task] }),
      );
      const gone =
        Date.now() - previous.at > 3_600_000 &&
        failures?.some((failure) => failure.arn === previous.task && failure.reason === "MISSING");
      if (!gone && !(tasks?.[0] && (await stopped(cluster, previous.task, true))))
        throw new SandboxCapacityError(true);
    }
    if (!reviewerMode() || !(await writeReviewerSlot(ownerId, previous?.launch, { launch, at })))
      throw new SandboxCapacityError(true);
  }
  const result = await ecs.send(
    new RunTaskCommand({
      cluster,
      taskDefinition,
      group,
      launchType: "FARGATE",
      platformVersion: "1.4.0",
      count: 1,
      clientToken: launch,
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
  if (group && !(await writeReviewerSlot(ownerId, launch, { launch, at, task: arn })))
    throw new SandboxCapacityError(true);
  recentlyStarted.set(family, { arn, at: Date.now() });
  return arn;
}

async function threadTaskDefinition(env: Env, family: string) {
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
  ownerId: string,
  onPhase: (phase: SandboxPhase) => void,
  room: SandboxRoom,
): Promise<Sandbox> {
  const env = config.parse({
    ...process.env,
    DOABLE_CLAUDE_SECRET_ARN: sandboxClaudeSource(ownerId),
  });
  const authority = createHmac("sha256", env.DOABLE_SANDBOX_SECRET)
    .update(`runtime:${projectId}`)
    .digest("hex");
  // ECS fixes the group at launch. It identifies the source ARN used to register this
  // exact revision, across web restarts, without reading the definition or the secret.
  const group = reviewerForOwner(ownerId)
    ? `${reviewerGroupPrefix}${ownerId}-${createHash("sha256").update(env.DOABLE_CLAUDE_SECRET_ARN).digest("hex")}`
    : undefined;
  const launch = admission.then(() => ensureTask(env, projectId, authority, room, group, ownerId));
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
    if (task && group && task.group !== group) throw new ReviewerClaudeError();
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
  env: Env,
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
    .update(`preview-claim:${projectId}:${expires}`)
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
  if (tasks?.[0]?.group?.startsWith(reviewerGroupPrefix) && !reviewerMode()) return null;
  return fargateEndpoint(env, projectId, tasks?.[0]);
}

/** Enforce closure from outside the sandbox, including busy tasks and pending launches. */
export async function stopClosedReviewerTasks() {
  const cluster = process.env.DOABLE_ECS_CLUSTER;
  if (!cluster || reviewerMode()) return;
  const { taskArns } = await ecs.send(
    new ListTasksCommand({ cluster, startedBy: threadStartedBy, maxResults: 100 }),
  );
  if (!taskArns?.length) return;
  const { tasks } = await ecs.send(new DescribeTasksCommand({ cluster, tasks: taskArns }));
  await Promise.all(
    (tasks ?? [])
      .filter(
        (task) =>
          task.taskArn &&
          task.startedBy === threadStartedBy &&
          task.group?.startsWith(reviewerGroupPrefix) &&
          task.desiredStatus === "RUNNING" &&
          threadFamily.test(task.taskDefinitionArn ?? ""),
      )
      .map((task) =>
        ecs.send(
          new StopTaskCommand({
            cluster,
            task: task.taskArn,
            reason: "Doable: reviewer access closed",
          }),
        ),
      ),
  );
}

/**
 * Every running thread sandbox by project, in one ListTasks and at most one DescribeTasks, so a
 * list of many stopped apps costs the same as a list of one. Never starts a task.
 */
export async function runningFargateSandboxes(): Promise<Map<string, Sandbox>> {
  const env = config.parse(process.env);
  const cluster = env.DOABLE_ECS_CLUSTER;
  const { taskArns = [] } = await ecs.send(
    new ListTasksCommand({
      cluster,
      startedBy: threadStartedBy,
      maxResults: 100,
    }),
  );
  const running = new Map<string, Sandbox>();
  if (!taskArns.length) return running;
  const { tasks = [] } = await ecs.send(new DescribeTasksCommand({ cluster, tasks: taskArns }));
  for (const task of tasks) {
    const projectId = threadFamily.exec(task.taskDefinitionArn ?? "")?.[1];
    const sandbox = projectId ? fargateEndpoint(env, projectId, task) : null;
    if (projectId && sandbox && task.desiredStatus === "RUNNING") running.set(projectId, sandbox);
  }
  return running;
}
