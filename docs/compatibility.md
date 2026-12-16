# Compatibility and verification

## Research baseline

Windows, OpenCode CLI **2.5.1**, `@opencode/plugin` **2.5.1** and matching client/schema declarations. Node 26.12.1, npm 12.2.3, Bun 1.4.5, TypeScript 6.0.3 and Biome 2.6.10 were present or used for this build. Development uses npm and Node; OpenCode loads compiled ESM. Retest on host upgrades, especially experimental APIs.

Primary references: [V2 package layout](https://opencode.ai/docs/build/plugins/), [plugin configuration](https://opencode.ai/docs/plugins/), [server lifecycle, commands, sessions, tools, events, permissions and storage](https://opencode.ai/docs/build/plugins/server/), [RPC](https://opencode.ai/docs/build/plugins/rpc/), [TUI](https://opencode.ai/docs/build/plugins/cli/), [OpenAPI](https://opencode.ai/docs/openapi.json). The pinned `dist/promise/session.d.ts` additionally specifies `experimental.idle`, its background jobs and admission semantics. `@opencode/plugin/promise/plugin` and `@opencode/plugin/tui/plugin` are exposed by the package's subpath exports. Registration is via V2 `define`/`setup`, `command.transform`, `tool.transform` and domain hooks. Cleanup aborts the filtered event subscription; host registrations are scoped to the plugin. A single dispatcher avoids repeatedly reloading global transforms for session-specific needs.

Optional integrations observed during implementation: [AFT](https://github.com/cortexkit/aft) plugin 0.73.2; [Magic Context](https://github.com/cortexkit/magic-context) plugin 0.49.138; [Plannotator](https://github.com/backnotprop/plannotator) plugin 0.29.29 and CLI 0.29.6; CodeGraph CLI 1.6.7 and MCP tool available, no index in the initial workspace. These are observations, not package dependencies or version guarantees. The live tools, supported operations and argument names were checked against the host surface. See [integration contracts](capabilities.md).

## What was tested

- `npm test` exercises real files, checksums, disk corruption, migrations, contending store instances, lifecycle and six analyzers. Mocked V2 hooks cover permissions, events, tool schemas, RPC rendering, synthetic admissions, switching, automation delivery and service failures. The 0.1.1 regression suite covers overlapping and paused edits, parallel receipts, repeated resume, read-only probes, runner summaries and project-name routing.
- `npm run smoke`: real OpenCode 2.5.1 standalone CLI processes in a temporary profile. Extracts an npm archive, installs its production dependencies, creates a session and seeds a validated running task through the storage engine. A command recovers it into WAITING; a second command in a new process transitions that same record to CANCELLED. Verifies the resulting file independently. A first `command.list` request on a fresh process was not a reliable readiness check; commands themselves wait for plugin setup.
- `npm run test:tui` uses the real OpenTUI test renderer and a fixture client. The sidebar was also checked in an isolated Windows OpenCode 2.5.1 terminal with a paused objective, `/ocpt status`, specialist activation and cancellation. OpenCode provides the optional Solid and OpenTUI peers. Development pins the renderer versions used by the SDK. The server does not import the renderer.
- Strict `tsc --noEmit`, build, Biome lint and formatting checks. No live model/provider was used for these checks. This does not certify end-to-end model behavior, real scheduled delivery or a joint session with every optional plugin. Experimental idle scheduling is tested with host-shaped fixtures; if the idle hook cannot register use manual continuation. No provider is guaranteed to use a tool correctly.

### 0.3 integration boundaries

Tests use local files and a real isolated OpenCode server for persisted scope amendments and recovery. Public GitHub responses, host permission denials, session capture, step events, metering and model decisions use fixtures. Native sidebar tests cover specification and cost readouts. No test sends private specifications to an external service. No new runtime package or model-facing tool is required.

### OCPT 2.0 & v0.6.0 implementation status

- **Implemented:** Cognitive Core (`classifyComplexity`, `ThinkCycle`, `CognitiveState`, evidence-gated hypothesis confirmation, rejection tracking, structured decisions with superseding, concrete `deriveNextAction`), Project Brain (`project-memory.json`, provenance & content-hash freshness, contradiction preservation as `disputed`, idempotent claim-matched consolidation, context-aware deterministic retrieval, backup recovery, workspace isolation), Impact-Aware Verification (`scope` preservation on independent edits, conservative invalidation on affected/shared/unknown edits), Intelligent Context Engine (`ContextPacket`, lazy capability detection, fingerprinting), Dynamic Specialist Delegation (`roleContracts`, `selectSpecialists`, `evidenceQuality`, synthesis, conflict detection & explicit `resolve`, interruption reconciliation), Structured Self-Evaluation Diagnostics, Mission Control 6-tab TUI (`Overview`, `Plan`, `Brain`, `Specialists`, `Telemetry`, `History`), detail popups with confirmed destructive actions, `1`–`6` panel keyboard navigation, `/ocpt think`, `/ocpt memory`, and deterministic cross-model evaluation & migration suites (`test/eval.test.mjs`, `test/migration.test.mjs`).
- **Cross-model compatibility:** OCPT is provider-neutral by architecture—it uses only OpenCode's selected model, tools, and permissions without provider-specific APIs or hidden chain-of-thought assumptions. Actual reasoning quality still depends on the underlying model's tool-use reliability.
- **Host-dependent / Graceful fallback:** Native specialist delegation relies on the host exposing a `subagent` or `task` tool with a `prompt` parameter in `SessionContext.tools`. When absent, OCPT provides structured single-agent role guidance instead. Direct worker-to-worker messaging is not provided by `@opencode/plugin` 2.5.1, so conflict reconciliation is parent-mediated.
- **Not implemented / Out of scope:** External embedding services or vector databases, proprietary hidden chain-of-thought extraction, permanent background agent swarms, and automatic self-modification of OCPT source code.

## Input reuse benchmark (0.2 baseline)

`npm run bench` uses the same small invoice objective and V2 fixture as the 0.1.1 baseline. On Windows with Node 26.12.1 the first reminder fell from 121 to 58 characters, and the first status result from 1,396 to 1,115. With that result visible, OCPT added zero messages and zero characters on the next ordinary tool step, versus one message and 148 characters before. Over ten such steps, the initial reminder, status and additional reminders total 1,173 instead of 2,997 characters (61% less). This comparison excludes the fixed tool schema, other plugins, tool call arguments, message framing, and the underlying conversation. It measures plugin text, not provider cache hits, tokens, or billing.

`test/cache.test.mjs` checks repeated requests and automatic continuation, lost or altered results, re-entry, changed models and modes, and warnings. A host that transforms the previous status beyond recognition will trigger a fresh handoff. A cache hit still depends on the provider and the rest of the request.

## Reproducible measurements (0.1.0 baseline)

Example `npm run bench` on Windows/Node 26.12.1, local temporary disk, one small task. Times in milliseconds. This harness mocks OpenCode callbacks, not the filesystem. Cold module load includes importing the test fixture and dependencies. Warm setup excludes host startup and tool execution. These are local measurements, not predictions of production latency.

| Metric | Observed |
| --- | ---: |
| Cold import including fixture, one sample | 365.03 ms |
| Warm registration, 50 samples, median / p95 | 0.022 / 0.420 ms |
| Registered server tools / commands | 1 / 1 |
| First lazy activation, single sample per module | 1.38–5.51 ms |
| Dormant / small active instruction block | 0 / 1,377 characters |
| Atomic update, 30 samples, median / p95 | 7.48 / 12.48 ms |
| Read + validation, 30 samples, median / p95 | 0.66 / 0.94 ms |
| Reload fixture + status + resume, 10 samples, median / p95 | 15.78 / 22.09 ms |

Activation samples: ArchGuard 5.51, ReviewPilot 2.81, TestMind 3.60, DevFlow 2.94, SupplyGuard 2.88, AgentScope 1.38 ms. `process.cpuUsage()` reported 0 ms over 1,002 ms dormant wall time, below useful measurement resolution. This does not establish zero CPU cost in OpenCode. No dependable isolated host CPU or token overhead was measured. There is a timer in the benchmark only to bound the sampling window.
