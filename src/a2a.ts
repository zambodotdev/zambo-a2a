import {
  PROVENANCE,
  ZamboJournalClient,
  type JournalEntry,
  type ZamboOptions,
} from "./client.js";

/**
 * Minimal structural shapes for Google A2A tasks and artifacts. The A2A SDK
 * packages are peer dependencies only; these types describe the fields this
 * add-on reads and writes, so plain objects with the same shape work too.
 */
export interface A2aArtifact {
  artifactId: string;
  name?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  parts?: unknown[];
  [key: string]: unknown;
}

export interface A2aTaskStatus {
  state?: string;
  timestamp?: string;
  [key: string]: unknown;
}

export interface A2aTask {
  id: string;
  contextId?: string;
  status?: A2aTaskStatus;
  artifacts?: A2aArtifact[];
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface A2aRequestContext {
  task?: A2aTask;
  taskId?: string;
  contextId?: string;
  [key: string]: unknown;
}

export interface A2aEventBus {
  publish: (event: unknown) => void;
  [key: string]: unknown;
}

export interface A2aAgentExecutor {
  execute: (
    requestContext: A2aRequestContext,
    eventBus: A2aEventBus,
    ...rest: unknown[]
  ) => Promise<void>;
  cancelTask?: (...args: unknown[]) => Promise<void>;
  [key: string]: unknown;
}

export type ZamboA2aOptions = ZamboOptions;

export const META_RECEIPT_ID = "aer1.receipt_id";
export const META_PROOF_URL = "aer1.proof_url";
export const META_PROVENANCE = "aer1.provenance";

function artifactToEntry(
  task: A2aTask,
  artifact: A2aArtifact,
  executorIdentity: string,
): JournalEntry {
  const now = new Date().toISOString();
  const stamp = task.status?.timestamp ?? now;
  const action =
    artifact.name ?? artifact.description ?? `artifact ${artifact.artifactId}`;
  return {
    jobId: task.id,
    unitId: artifact.artifactId,
    executorIdentity,
    action,
    startedAt: stamp,
    completedAt: stamp,
  };
}

function isCompletedTask(task: unknown): task is A2aTask {
  if (!task || typeof task !== "object") return false;
  const candidate = task as A2aTask;
  return (
    typeof candidate.id === "string" &&
    candidate.status?.state === "completed" &&
    Array.isArray(candidate.artifacts)
  );
}

/**
 * Stamp every artifact of a completed task with a Zambo verifiable receipt.
 * Sets artifact.metadata["aer1.receipt_id"], ["aer1.proof_url"], and
 * ["aer1.provenance"]. Tasks that are not completed are returned unchanged.
 * Failures are swallowed unless options.required is true. Returns the task.
 */
export async function stampTask<T extends A2aTask>(
  task: T,
  options: ZamboA2aOptions = {},
  client?: ZamboJournalClient,
): Promise<T> {
  if (!isCompletedTask(task)) return task;
  const zambo = client ?? new ZamboJournalClient(options);
  const executorIdentity =
    zambo.resolved.executorIdentity ?? "a2a-agent";
  await Promise.all(
    (task.artifacts ?? []).map(async (artifact) => {
      const receipt = await zambo.logSafe(
        artifactToEntry(task, artifact, executorIdentity),
      );
      if (!receipt) return;
      artifact.metadata = artifact.metadata ?? {};
      artifact.metadata[META_RECEIPT_ID] = receipt.id;
      artifact.metadata[META_PROOF_URL] = receipt.proofUrl;
      artifact.metadata[META_PROVENANCE] = PROVENANCE;
    }),
  );
  return task;
}

/**
 * Wrap an A2A agent executor so the task it completes gets its artifacts
 * stamped with Zambo verifiable receipts. The wrapper delegates execute(),
 * watches the event bus for the completed task (and also checks
 * requestContext.task afterwards), then stamps it. The host executor's
 * behavior is otherwise unchanged, and receipt failures never break it
 * unless options.required is true.
 */
export function withZamboReceipts<T extends A2aAgentExecutor>(
  executor: T,
  options: ZamboA2aOptions = {},
): T {
  const client = new ZamboJournalClient(options);
  const wrapped: A2aAgentExecutor = {
    ...executor,
    async execute(requestContext, eventBus, ...rest) {
      let captured: A2aTask | undefined;
      const originalPublish =
        eventBus && typeof eventBus.publish === "function"
          ? eventBus.publish.bind(eventBus)
          : undefined;
      if (eventBus && originalPublish) {
        eventBus.publish = (event: unknown) => {
          if (isCompletedTask(event)) captured = event;
          return originalPublish(event);
        };
      }
      try {
        await executor.execute(requestContext, eventBus, ...rest);
      } finally {
        if (eventBus && originalPublish) eventBus.publish = originalPublish;
      }
      const task = captured ?? requestContext?.task;
      if (task) await stampTask(task, options, client);
    },
  };
  if (typeof executor.cancelTask === "function") {
    wrapped.cancelTask = executor.cancelTask.bind(executor);
  }
  return wrapped as T;
}
