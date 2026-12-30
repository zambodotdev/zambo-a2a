import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildJournalArguments,
  resolveOptions,
  stampTask,
  withZamboReceipts,
} from "../dist/index.js";

const RECEIPT_ID = "11111111-2222-3333-4444-555555555555";
const PROOF_URL = `https://zambo.dev/r/${RECEIPT_ID}`;

function rpcResponse(payload) {
  return {
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify(payload),
  };
}

/** A mocked MCP endpoint, answering initialize and tools/call. */
function mockEndpoint({ receiptMeta, fail = false, hang = false } = {}) {
  const requests = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    if (hang) return new Promise(() => {});
    if (body.method === "initialize") {
      return rpcResponse({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-03-26" } });
    }
    if (body.method === "notifications/initialized") {
      return { status: 202, headers: { get: () => null }, text: async () => "" };
    }
    if (body.method === "tools/call") {
      if (fail) throw new Error("connection refused");
      const meta = receiptMeta ?? { id: RECEIPT_ID, proof_url: PROOF_URL };
      return rpcResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          content: [{ type: "text", text: "logged" }],
          _meta: { "dev.zambo/receipt": meta },
        },
      });
    }
    throw new Error(`unexpected method ${body.method}`);
  };
  return { fetchImpl, requests };
}

function completedTask(overrides = {}) {
  return {
    id: "task-1",
    contextId: "ctx-1",
    status: { state: "completed", timestamp: "2026-12-22T12:00:00.000Z" },
    artifacts: [
      { artifactId: "art-1", name: "report.md", parts: [{ kind: "text", text: "SECRET_ARTIFACT_BODY" }] },
      { artifactId: "art-2", name: "data.json", parts: [] },
    ],
    ...overrides,
  };
}

function toolCalls(requests) {
  return requests.filter((r) => r.method === "tools/call");
}

test("stampTask stamps every artifact of a completed task", async () => {
  const { fetchImpl, requests } = mockEndpoint();
  const task = completedTask();
  const result = await stampTask(task, { fetchImpl, executorIdentity: "agent-a" });
  assert.equal(result, task);
  for (const artifact of task.artifacts) {
    assert.equal(artifact.metadata["aer1.receipt_id"], RECEIPT_ID);
    assert.equal(artifact.metadata["aer1.proof_url"], PROOF_URL);
    assert.equal(artifact.metadata["aer1.provenance"], "LOGGED BY AGENT");
  }
  assert.equal(toolCalls(requests).length, 2);
});

test("falls back to https://zambo.dev/r/<id> when the server sends no proof_url", async () => {
  const { fetchImpl } = mockEndpoint({ receiptMeta: { id: RECEIPT_ID } });
  const task = completedTask();
  await stampTask(task, { fetchImpl, executorIdentity: "agent-a" });
  assert.equal(
    task.artifacts[0].metadata["aer1.proof_url"],
    `https://zambo.dev/r/${RECEIPT_ID}`,
  );
});

test("tasks that are not completed are left untouched", async () => {
  const { fetchImpl, requests } = mockEndpoint();
  const task = completedTask({ status: { state: "working" } });
  await stampTask(task, { fetchImpl, executorIdentity: "agent-a" });
  assert.equal(task.artifacts[0].metadata, undefined);
  assert.equal(toolCalls(requests).length, 0);
});

test("no raw artifact content is sent to the MCP endpoint", async () => {
  const { fetchImpl, requests } = mockEndpoint();
  const task = completedTask();
  await stampTask(task, { fetchImpl, executorIdentity: "agent-a" });
  const raw = JSON.stringify(toolCalls(requests));
  assert.ok(!raw.includes("SECRET_ARTIFACT_BODY"));
  const args = toolCalls(requests)[0].params.arguments;
  assert.equal(args.job_id, "task-1");
  assert.equal(args.inputs.operation, "task-1:art-1");
});

test("retry key is stable across repeated stamping of the same artifact", async () => {
  const opts = resolveOptions({ executorIdentity: "agent-a" });
  const entry = {
    jobId: "task-1",
    unitId: "art-1",
    action: "report.md",
    startedAt: "2026-12-22T12:00:00.000Z",
    completedAt: "2026-12-22T12:00:00.000Z",
  };
  const first = buildJournalArguments(entry, opts);
  const second = buildJournalArguments(entry, opts);
  assert.deepEqual(first, second);
  assert.equal(first.inputs.operation, "task-1:art-1");
});

test("failures are swallowed by default", async () => {
  const { fetchImpl } = mockEndpoint({ fail: true });
  const task = completedTask();
  await stampTask(task, { fetchImpl, executorIdentity: "agent-a", debug: () => {} });
  assert.equal(task.artifacts[0].metadata, undefined);
});

test("failures raise when required is true", async () => {
  const { fetchImpl } = mockEndpoint({ fail: true });
  const task = completedTask();
  await assert.rejects(() =>
    stampTask(task, { fetchImpl, executorIdentity: "agent-a", required: true }),
  );
});

test("timeout is honored: a hanging endpoint fails fast and is swallowed", async () => {
  const { fetchImpl } = mockEndpoint({ hang: true });
  const task = completedTask();
  const started = Date.now();
  await stampTask(task, {
    fetchImpl,
    executorIdentity: "agent-a",
    timeoutMs: 60,
    debug: () => {},
  });
  assert.ok(Date.now() - started < 2000);
  assert.equal(task.artifacts[0].metadata, undefined);
});

test("withZamboReceipts stamps the task published on the event bus", async () => {
  const { fetchImpl } = mockEndpoint();
  const task = completedTask();
  const executor = {
    async execute(_ctx, eventBus) {
      eventBus.publish(task);
    },
  };
  const wrapped = withZamboReceipts(executor, { fetchImpl, executorIdentity: "agent-a" });
  const published = [];
  const eventBus = { publish: (event) => published.push(event) };
  await wrapped.execute({ taskId: "task-1" }, eventBus);
  assert.equal(published.length, 1);
  assert.equal(task.artifacts[0].metadata["aer1.receipt_id"], RECEIPT_ID);
  assert.equal(task.artifacts[1].metadata["aer1.proof_url"], PROOF_URL);
});

test("withZamboReceipts also stamps requestContext.task when nothing is published", async () => {
  const { fetchImpl } = mockEndpoint();
  const task = completedTask();
  const executor = { async execute() {} };
  const wrapped = withZamboReceipts(executor, { fetchImpl, executorIdentity: "agent-a" });
  await wrapped.execute({ task }, { publish: () => {} });
  assert.equal(task.artifacts[0].metadata["aer1.receipt_id"], RECEIPT_ID);
});

test("withZamboReceipts never breaks the host executor on receipt failure", async () => {
  const { fetchImpl } = mockEndpoint({ fail: true });
  const task = completedTask();
  let ran = false;
  const executor = {
    async execute(_ctx, eventBus) {
      ran = true;
      eventBus.publish(task);
    },
  };
  const wrapped = withZamboReceipts(executor, {
    fetchImpl,
    executorIdentity: "agent-a",
    debug: () => {},
  });
  await wrapped.execute({}, { publish: () => {} });
  assert.equal(ran, true);
  assert.equal(task.artifacts[0].metadata, undefined);
});
