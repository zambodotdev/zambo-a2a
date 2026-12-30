# @zambo/a2a

Stamp every artifact of a completed Google A2A task with a Zambo verifiable receipt, so work handed from one agent to another leaves a record anyone can check. Receipts follow AER-1, the open standard for AI agent execution receipts, created by Brennan Zambo.

Zambo is the verifiable work layer for AI: https://zambo.dev

## Install

```bash
npm install @zambo/a2a
```

The A2A SDK (`@a2a-js/sdk`) is an optional peer dependency. The wrapper works with any executor and task objects that carry the standard A2A fields.

## Usage

One line to enable, by wrapping your agent executor:

```ts
import { withZamboReceipts } from "@zambo/a2a";

const executor = withZamboReceipts(myAgentExecutor, { executorIdentity: "my-agent" });
```

For servers that do not use an executor wrapper, stamp a task directly:

```ts
import { stampTask } from "@zambo/a2a";

await stampTask(task, { executorIdentity: "my-agent" });
```

## What gets stamped

For each artifact in a completed task, one receipt is created and the artifact metadata gains:

- `aer1.receipt_id`: the id of the Zambo receipt created for the artifact.
- `aer1.proof_url`: the public proof page for that receipt.
- `aer1.provenance`: always `LOGGED BY AGENT` (see the honesty note below).

The add-on calls the Zambo MCP tool `journal_log`. It sends only the task id, artifact id, artifact name, agent name, and timestamps. Artifact contents and part bodies are never sent. A SHA-256 hash of redacted output is sent only when you opt in with the `redactedInputsHash` option. Retries are safe: the same artifact always produces the same `inputs.operation`, so the server returns the original receipt instead of writing a duplicate. Tasks that are not in the completed state are left untouched.

## Environment variables

- `ZAMBO_MCP_URL`: MCP endpoint. Default `https://zambo.dev/mcp?full=true`.
- `ZAMBO_KEY`: your Zambo pass or trial key, passed as `zambo_key`.
- `ZAMBO_SESSION_ID`: optional Zambo session id.
- `ZAMBO_LIVE_TEST`: set to `1` to enable the live smoke test.

Options such as `executorIdentity`, `timeoutMs` (default 3000), and `required` can be passed to `withZamboReceipts()` or `stampTask()` and override the environment.

## Access

`journal_log` follows the normal Zambo access rules: the first job is free on select tools, then a 72-hour free trial or a pass (Day Pass $0.99, Zambo Pass $29, Lifetime $250) is required. Set `ZAMBO_KEY` to your key. The add-on never attempts payment on its own.

## Failure behavior

This add-on never breaks the host app. Network errors, timeouts, refusals, and quota limits are swallowed and logged at debug level, and the task continues without receipt metadata. Pass `required: true` only if you want failures to raise instead.

## Honesty note

These receipts are agent-reported records, provenance class `LOGGED BY AGENT`. A verifiable receipt proves the saved record has not changed since it was saved. It does not prove the step happened exactly as described, and it does not prove the answer was correct.

Example proof page: https://zambo.dev/r/59d5b4de-116d-4a81-becb-6eb51fb1db19

## License

MIT. Created by Brennan Zambo.
