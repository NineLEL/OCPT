import assert from "node:assert/strict";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ProjectBrain } from "../dist/brain.js";
import {
	applyCognitiveUpdate,
	createCognitiveState,
} from "../dist/cognitive.js";
import { options } from "../dist/config.js";
import { consolidateExperience } from "../dist/diagnostics.js";
import { covered, create, ready, update } from "../dist/state.js";
import { Store } from "../dist/store.js";
import { fixture, workspace } from "./fixture.mjs";

test("Scenario A: persistent project knowledge retrieves relevant constraints and excludes unrelated memories", async (t) => {
	const store = await workspace(t);
	const f = await fixture(t, {}, store);

	// Seed an unrelated memory
	await f.r.brain.add({
		category: "testing",
		title: "Graphics shader tests require headless EGL",
		content: "Set HEADLESS_EGL=1 before running shader benchmarks",
		tags: ["graphics", "shader"],
		evidence: [
			{
				type: "file",
				reference: "test/shader.test.mjs",
				observedAt: new Date().toISOString(),
			},
		],
		status: "verified",
	});

	// Task 1 discovers and confirms a payment architecture constraint
	await f.cmd(
		'start {"objective":"Fix payment retry idempotency","constraints":["All payment retries must reuse the original idempotency key"],"criteria":["Payment retry tests pass"]}',
	);
	await f.context();
	await f.call({
		action: "update",
		data: JSON.stringify({
			cognitive: {
				phase: "deciding",
				decision: {
					id: "D1",
					choice: "Persist payment idempotency key before dispatch",
					alternatives: ["Generate new key per retry"],
					rationale: "Prevents duplicate charges during timeout retries",
					consequences: ["Requires idempotency store lookup"],
					criteria: [0],
				},
			},
		}),
	});
	await f.hooks["execute.before"]({
		sessionID: "s",
		id: "chk-a1",
		tool: "bash",
		input: { command: "node --test test/payment.test.mjs" },
	});
	await f.hooks["execute.after"]({
		sessionID: "s",
		id: "chk-a1",
		tool: "bash",
		input: { command: "node --test test/payment.test.mjs" },
		status: "completed",
		result: { content: "4 tests passed\n", metadata: { exitCode: 0 } },
	});
	await f.call({
		action: "update",
		data: JSON.stringify({
			criterion: 0,
			proof: f.task().proofs[0].id,
			summary: "4 payment retry tests passed",
		}),
	});
	assert.equal(f.task().status, "COMPLETED");

	// Task 2 on a related payment objective retrieves payment knowledge, NOT shader memory
	await f.cmd("start Handle payment timeout exceptions safely", "s2");
	const ctx2 = await f.context({ sessionID: "s2" });
	assert.ok(ctx2);
	const status2 = JSON.parse(
		(await f.call({ action: "status" }, "s2")).content,
	);
	const retrieved = status2.contextPacket.projectMemory;
	assert.ok(
		retrieved.some((m) => m.title.toLowerCase().includes("idempotency")),
		JSON.stringify(retrieved),
	);
	assert.ok(
		!retrieved.some((m) => m.title.toLowerCase().includes("shader")),
		"Unrelated shader memory should not be injected",
	);
});

test("Scenario B: rejected hypothesis remains explicitly rejected and unconfirmed claims cannot be confirmed without evidence", async (t) => {
	const store = await workspace(t);
	const f = await fixture(t, { mode: "deep" }, store);
	await f.cmd("start Investigate database request timeouts");
	await f.context();

	// Attempting to confirm without evidence is downgraded safely
	await f.call({
		action: "update",
		data: JSON.stringify({
			cognitive: {
				phase: "hypothesizing",
				hypothesis: {
					id: "H0",
					claim: "DNS resolver is stalling",
					confidence: 0.9,
					evidence: [],
					status: "confirmed",
				},
			},
		}),
	});
	assert.notEqual(
		f.task().cognitive.hypotheses.find((h) => h.id === "H0")?.status,
		"confirmed",
	);

	// Create and reject H1 with contradicting evidence
	await f.call({
		action: "update",
		data: JSON.stringify({
			cognitive: {
				hypothesis: {
					id: "H1",
					claim: "Connection pool causes request timeouts",
					confidence: 0.1,
					contradictingEvidence: [
						"Timeouts still reproduce when bypassing connection pool",
					],
					rejectionReason:
						"Reproduced identical timeout without the connection pool",
					status: "rejected",
				},
			},
		}),
	});

	// Simulate restart and resume
	f.close();
	const restarted = await fixture(t, { mode: "deep" }, store);
	await restarted.cmd("resume");
	await restarted.context();
	const st = JSON.parse((await restarted.call({ action: "status" })).content);
	assert.ok(
		st.contextPacket.cognitive.rejectedApproaches?.some((r) =>
			r.includes("Connection pool causes request timeouts"),
		),
	);
	const h1 = st.contextPacket.cognitive.hypotheses.find((h) => h.id === "H1");
	assert.equal(h1.status, "rejected");
	assert.match(h1.rejectionReason, /without the connection pool/);
});

test("Scenario C: context interruption restores decisions, discoveries, and next action without full transcript", async (t) => {
	const store = await workspace(t);
	const f = await fixture(t, {}, store);
	await f.cmd("start Migrate session token storage");
	await f.context();
	await f.call({
		action: "update",
		data: JSON.stringify({
			discovery: "src/auth/tokens.ts writes tokens synchronously",
			cognitive: {
				phase: "deciding",
				decision: {
					id: "D1",
					choice: "Use atomic write-and-rename for token files",
					alternatives: ["In-place truncate"],
					rationale: "Prevents partial writes during crash",
					consequences: ["Requires temp file cleanup"],
				},
				openQuestion: "Does Windows file rename fail if target is open?",
			},
		}),
	});

	// Simulate host interruption & transfer to a new session
	await f.cmd("pause");
	const taskId = f.task().id;
	f.close();

	const resumed = await fixture(t, {}, store);
	await resumed.cmd(`resume ${taskId}`, "s-new");
	await resumed.context({ sessionID: "s-new", messages: [] });
	const st = JSON.parse(
		(await resumed.call({ action: "status" }, "s-new")).content,
	);
	assert.ok(
		st.decisions.some((d) =>
			d.includes("Use atomic write-and-rename for token files"),
		),
	);
	assert.ok(st.discoveries.some((d) => d.includes("src/auth/tokens.ts")));
	assert.match(st.contextPacket.cognitive.nextAction, /Windows file rename/i);
});

test("Scenario D: impact-aware verification preserves unrelated scoped evidence and invalidates affected or shared edits", async (t) => {
	const f = await fixture(t);
	await f.cmd(
		'start {"objective":"Harden payment retries","criteria":["Payment retry tests pass","UI badge lint passes"]}',
	);
	await f.context();

	// Run targeted payment test check
	await f.hooks["execute.before"]({
		sessionID: "s",
		id: "chk-pay",
		tool: "bash",
		input: { command: "node --test test/payment.test.mjs" },
	});
	await f.hooks["execute.after"]({
		sessionID: "s",
		id: "chk-pay",
		tool: "bash",
		input: { command: "node --test test/payment.test.mjs" },
		status: "completed",
		result: { content: "6 tests passed\n", metadata: { exitCode: 0 } },
	});
	const payProof = f.task().proofs[0].id;
	await f.call({
		action: "update",
		data: JSON.stringify({
			criterion: 0,
			proof: payProof,
			summary: "6 payment retry tests passed",
			scope: ["src/payment/", "test/payment.test.mjs"],
		}),
	});
	assert.equal(f.task().evidence[0].status, "verified");

	// Edit an unrelated UI styling file -> payment verification stays valid!
	await f.hooks["execute.before"]({
		sessionID: "s",
		id: "edit-css",
		tool: "edit",
		input: { path: "src/ui/styles.css" },
	});
	await f.hooks["execute.after"]({
		sessionID: "s",
		id: "edit-css",
		tool: "edit",
		input: { path: "src/ui/styles.css" },
		status: "completed",
		result: { content: "ok" },
	});
	assert.equal(f.task().evidence[0].status, "verified");

	// Edit directly related payment file -> payment verification becomes stale!
	await f.hooks["execute.before"]({
		sessionID: "s",
		id: "edit-pay",
		tool: "edit",
		input: { path: "src/payment/retry.ts" },
	});
	await f.hooks["execute.after"]({
		sessionID: "s",
		id: "edit-pay",
		tool: "edit",
		input: { path: "src/payment/retry.ts" },
		status: "completed",
		result: { content: "ok" },
	});
	assert.equal(f.task().evidence[0].status, "stale");
	assert.match(f.task().evidence[0].staleReason, /src\/payment\/retry\.ts/);
	assert.equal(covered(f.task()), false);

	// Edit shared root manifest -> conservatively clears all evidence
	await f.hooks["execute.before"]({
		sessionID: "s",
		id: "edit-pkg",
		tool: "edit",
		input: { path: "package.json" },
	});
	await f.hooks["execute.after"]({
		sessionID: "s",
		id: "edit-pkg",
		tool: "edit",
		input: { path: "package.json" },
		status: "completed",
		result: { content: "ok" },
	});
	assert.equal(f.task().evidence.length, 0);
});

test("Scenario E: contradictory specialist findings block completion until explicitly reconciled", async (t) => {
	const f = await fixture(t, { mode: "deep" });
	await f.cmd("start Redesign cache invalidation architecture");
	await f.context();

	const d1 = JSON.parse(
		(
			await f.call({
				action: "delegate",
				data: JSON.stringify({
					op: "plan",
					assignment: {
						role: "Architect",
						objective: "Design cache invalidation",
						scope: ["src/cache.ts"],
					},
				}),
			})
		).content,
	);
	const d2 = JSON.parse(
		(
			await f.call({
				action: "delegate",
				data: JSON.stringify({
					op: "plan",
					assignment: {
						role: "Security",
						objective: "Audit cache invalidation safety",
						scope: ["src/cache.ts"],
					},
				}),
			})
		).content,
	);

	await f.call({
		action: "delegate",
		data: JSON.stringify({
			op: "complete",
			result: {
				taskId: d1.delegation.task.id,
				summary: "Keep stale entries served while revalidating",
				findings: ["Stale-while-revalidate cuts p99 latency in half"],
				evidence: ["src/cache.ts:24"],
				recommendations: ["Serve stale cache entries across auth checks"],
			},
		}),
	});
	const res2 = JSON.parse(
		(
			await f.call({
				action: "delegate",
				data: JSON.stringify({
					op: "complete",
					result: {
						taskId: d2.delegation.task.id,
						summary: "Stale auth cache entries allow revoked tokens",
						findings: [
							"Revoked tokens remain valid for 60s if stale entries are served",
						],
						evidence: ["src/cache.ts:41"],
						recommendations: [
							"Do not serve stale cache entries across auth checks",
						],
						risks: ["Revoked session bypass"],
					},
				}),
			})
		).content,
	);
	assert.equal(res2.conflicts.length, 1);
	assert.equal(res2.conflicts[0].severity, "high");
	assert.equal(res2.conflicts[0].resolved, false);

	// Even with a passing test receipt, unresolved high-severity conflict blocks completion
	await f.hooks["execute.before"]({
		sessionID: "s",
		id: "chk-e",
		tool: "bash",
		input: { command: "npm test" },
	});
	await f.hooks["execute.after"]({
		sessionID: "s",
		id: "chk-e",
		tool: "bash",
		input: { command: "npm test" },
		status: "completed",
		result: { content: "10 tests passed\n", metadata: { exitCode: 0 } },
	});
	await f.call({
		action: "update",
		data: JSON.stringify({
			criterion: 0,
			proof: f.task().proofs[0].id,
			summary: "10 tests passed",
		}),
	});
	assert.notEqual(f.task().status, "COMPLETED");

	// Resolve conflict explicitly
	const resolved = JSON.parse(
		(
			await f.call({
				action: "delegate",
				data: JSON.stringify({
					op: "resolve",
					taskIds: [d1.delegation.task.id, d2.delegation.task.id],
					resolution:
						"Bypass stale-while-revalidate for auth tokens; keep it only for public reads",
				}),
			})
		).content,
	);
	assert.equal(resolved.resolved, 2);
	assert.equal(resolved.conflicts[0].resolved, true);
	assert.equal(covered(f.task()), true);
});

test("Scenario F: adaptive planning preserves completed steps, prioritizes critical path, and prevents duplicate or endless replans", () => {
	const settings = options.parse({});
	const task = create(
		"s",
		{ objective: "Update payment retry flow", criteria: ["Retries verified"] },
		settings,
	);

	update(task, {
		plan: [
			{ label: "Inspect existing retry handler", depends: [], risk: "low" },
			{ label: "Patch retry loop", depends: [0], risk: "medium" },
			{ label: "Add regression tests", depends: [1], risk: "low" },
		],
		done: 0,
	});

	// Discover unexpected timeout dependency -> insert investigation before patching
	update(task, {
		strategy: "Investigate timeout handler before patching retry loop",
		plan: [
			{ label: "Inspect existing retry handler", depends: [], risk: "low" },
			{ label: "Investigate timeout idempotency", depends: [0], risk: "high" },
			{ label: "Update docs note", depends: [0], risk: "low" },
			{ label: "Patch retry loop", depends: [1], risk: "medium" },
		],
	});

	assert.equal(task.plan[0].done, true);
	assert.equal(task.strategy.changes, 1);
	assert.equal(task.strategy.history?.length, 1);
	// Critical-path ready() picks step 1 (high risk + unblocks step 3) ahead of step 2 (low risk leaf)
	assert.deepEqual(ready(task), [1, 2]);

	// Duplicate milestone labels rejected
	assert.throws(
		() =>
			update(task, {
				strategy: "Bad duplicate",
				plan: [
					{ label: "Inspect existing retry handler", depends: [], risk: "low" },
					{ label: "Patch retry loop", depends: [0], risk: "medium" },
					{ label: "patch retry loop", depends: [1], risk: "medium" },
				],
			}),
		/Duplicate milestone/,
	);
});

test("Scenario G: consolidation isolates claim evidence, stays idempotent across restarts, preserves contradictions, and tracks content hashes", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "ocpt-eval-g-"));
	t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
	const retryFile = join(dir, "retry.ts");
	await writeFile(retryFile, "export const retry = () => 1;\n");

	const store = new Store(dir, "ws-g", dir);
	const brain = new ProjectBrain(store.path);
	const settings = options.parse({});
	const task = create(
		"s",
		{
			objective: "Refactor retry module",
			criteria: ["API compatibility preserved", "Retry regression tests pass"],
		},
		settings,
	);
	task.cognitive = createCognitiveState(
		{
			objective: task.objective,
			criteria: task.criteria,
			constraints: [],
			exclusions: [],
		},
		settings,
	);
	applyCognitiveUpdate(task.cognitive, {
		decision: {
			id: "D1",
			choice: "Keep public API signatures stable",
			alternatives: ["Break public API"],
			rationale: "Downstream callers depend on existing exports",
			consequences: ["Requires thin adapter"],
		},
	});
	applyCognitiveUpdate(task.cognitive, {
		decision: {
			id: "D2",
			choice: "Replace retry backoff implementation",
			alternatives: ["Keep linear sleep"],
			rationale: "Exponential jitter reduces retry storms",
			consequences: ["Slightly longer max wait"],
			criteria: [1],
		},
	});
	// Attach test receipt ONLY for criterion 1 (retry regression tests)
	task.evidence.push({
		criterion: 1,
		summary: "Retry regression suite passed",
		at: Date.now(),
		status: "verified",
		receipt: {
			id: "11111111-1111-4111-8111-111111111111",
			tool: "bash",
			at: Date.now(),
			proof: "a".repeat(64),
			check: "test",
		},
	});

	const first = await consolidateExperience(task, brain, { workspaceDir: dir });
	assert.equal(first.saved, 2);

	// D1 had NO matching receipt -> MUST remain provisional (never inherit D2's retry test!)
	const d1Hits = await brain.search("public API signatures", {
		trackAccess: false,
	});
	assert.equal(d1Hits[0].memory.status, "provisional");

	// D2 matched criterion 1 -> verified
	const d2Hits = await brain.search("retry backoff implementation", {
		trackAccess: false,
	});
	assert.equal(d2Hits[0].memory.status, "verified");

	// Second consolidation on a fresh ProjectBrain instance is 100% idempotent
	const brain2 = new ProjectBrain(store.path);
	const second = await consolidateExperience(task, brain2, {
		workspaceDir: dir,
	});
	assert.equal(second.saved, 0);
	assert.equal(second.unchanged, 2);
	assert.equal((await brain2.stats()).total, 2);

	// Contradiction handling: opposing claim preserves BOTH and marks disputed
	const conflict = await brain2.add({
		category: "decision",
		title: "Do not replace retry backoff implementation",
		content:
			"Avoid exponential jitter in retry backoff implementation due to SLA cap",
		evidence: [
			{
				type: "file",
				reference: "retry.ts",
				observedAt: new Date().toISOString(),
			},
		],
		status: "verified",
	});
	assert.equal(conflict.disputed, true);
	assert.equal(conflict.memory.status, "disputed");
	const originalD2 = await brain2.get(d2Hits[0].memory.id);
	assert.equal(originalD2?.status, "disputed");
	assert.ok(originalD2?.contradictsIds.includes(conflict.memory.id));

	// Content-hash staleness: touching mtime without changing bytes stays fresh; changing bytes marks stale
	const hashed = await brain2.add(
		{
			category: "architecture",
			title: "Retry module returns numeric attempt count",
			content: "retry.ts exports retry helper returning 1",
			evidence: [
				{
					type: "file",
					reference: "retry.ts",
					observedAt: new Date().toISOString(),
				},
			],
			status: "verified",
		},
		{ workspaceDir: dir },
	);
	assert.ok(hashed.memory.evidence[0].contentHash);
	const future = new Date(Date.now() + 10_000);
	await utimes(retryFile, future, future);
	const afterTouch = await brain2.checkStaleness(dir);
	assert.ok(
		!afterTouch.includes(hashed.memory.id),
		"Content-hashed memory should remain fresh when bytes are unchanged",
	);

	await writeFile(retryFile, "export const retry = () => 2;\n");
	const staleAfterEdit = await brain2.checkStaleness(dir);
	assert.ok(staleAfterEdit.includes(hashed.memory.id));
});
