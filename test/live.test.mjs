import assert from "node:assert/strict";
import { test } from "node:test";
import { stampTask } from "../dist/index.js";

// Live smoke test. Skipped unless ZAMBO_LIVE_TEST=1. It stamps one artifact
// of a completed task against the live Zambo MCP and checks that the
// returned proof URL loads. Access follows the normal rules: the first job
// is free on select tools, then a 72-hour trial or a pass is required, so
// set ZAMBO_KEY when running this outside a fresh trial.
test(
  "live: stampTask returns a receipt whose proof url loads",
  { skip: process.env.ZAMBO_LIVE_TEST !== "1" },
  async () => {
    const task = {
      id: `live-test-${Date.now()}`,
      status: { state: "completed", timestamp: new Date().toISOString() },
      artifacts: [{ artifactId: "art-1", name: "live smoke test artifact", parts: [] }],
    };
    await stampTask(task, {
      executorIdentity: "zambo-a2a-live-test",
      timeoutMs: 15000,
      required: true,
    });
    const proofUrl = task.artifacts[0].metadata["aer1.proof_url"];
    assert.ok(proofUrl);
    const response = await fetch(proofUrl, { redirect: "follow" });
    assert.ok(response.status < 400, `proof url returned ${response.status}`);
  },
);
