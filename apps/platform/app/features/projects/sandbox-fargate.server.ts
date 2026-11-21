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

import type { Sandbox } from "./sandbox.server";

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
});

// The demo runs one web process; serialize admission across different threads as well.
let admission = Promise.resolve();
const recentlyStarted = new Map<string, string>();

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

async function ensureTask(env: z.infer<typeof config>, projectId: string, authority: string) {
  const cluster = env.DOABLE_ECS_CLUSTER;
  const family = `doable-thread-${projectId}`;
  const running = await ecs.send(
    new ListTasksCommand({ cluster, family, desiredStatus: "RUNNING" }),
  );
  const existing = running.taskArns?.[0];
  if (existing) return existing;
  if (recentlyStarted.size) {
    const result = await ecs.send(
      new DescribeTasksCommand({ cluster, tasks: [...recentlyStarted.values()] }),
    );
    for (const [name, arn] of recentlyStarted) {
      if (result.tasks?.some((task) => task.taskArn === arn && task.lastStatus === "STOPPED"))
        recentlyStarted.delete(name);
    }
    const recent = recentlyStarted.get(family);
    if (recent) return recent;
  }
  const all = await ecs.send(
    new ListTasksCommand({ cluster, desiredStatus: "RUNNING", maxResults: 5 }),
  );
  // At most three workspace tasks plus the single web task on this dedicated cluster.
  const known = new Set([...(all.taskArns ?? []), ...recentlyStarted.values()]);
  if (known.size >= 4 || all.nextToken) throw new Error("The demo sandbox limit has been reached");

  const ap = await accessPoint(env.DOABLE_EFS_ID, family);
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
  const result = await ecs.send(
    new RunTaskCommand({
      cluster,
      taskDefinition: taskDefinition.taskDefinitionArn,
      launchType: "FARGATE",
      platformVersion: "1.4.0",
      count: 1,
      clientToken: crypto.randomUUID(),
      startedBy: family,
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
              { name: "DOABLE_IDLE_MS", value: "300000" },
            ],
          },
        ],
      },
    }),
  );
  const arn = result.tasks?.[0]?.taskArn;
  if (!arn) throw new Error("Thread task did not launch");
  recentlyStarted.set(family, arn);
  return arn;
}

export async function startFargateSandbox(projectId: string): Promise<Sandbox> {
  const env = config.parse(process.env);
  const authority = createHmac("sha256", env.DOABLE_SANDBOX_SECRET)
    .update(`runtime:${projectId}`)
    .digest("hex");
  const launch = admission.then(() => ensureTask(env, projectId, authority));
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
    if (task?.lastStatus === "STOPPED")
      throw new Error(
        `Thread task stopped before becoming ready: ${task.stoppedReason ?? task.stopCode ?? "no ECS reason"}`,
      );
    const endpoint = fargateEndpoint(env, projectId, task);
    if (endpoint) return endpoint;
    await new Promise((resolve) => setTimeout(resolve, 1000));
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
