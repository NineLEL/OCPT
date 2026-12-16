import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { analyze as analyzeArch } from "../dist/capabilities/arch.js";
import { analyze as analyzeReview } from "../dist/capabilities/review.js";
import { analyze as analyzeTests } from "../dist/capabilities/tests.js";
import {
	checkCommand,
	extractCheckScope,
	extractMutatedPaths,
	highImpact,
} from "../dist/observe.js";
import { fixture } from "./fixture.mjs";

test("Track A: /ocpt attest completion consolidates verified decisions into Project Brain", async (t) => {
	const f = await fixture(t);
	await f.cmd(
		'start {"objective":"Harden webhook signatures","criteria":["Manual verification in staging"]}',
	);
	await f.call({
		action: "update",
		data: JSON.stringify({
			cognitive: {
				phase: "deciding",
				decision: {
					id: "D1",
					choice: "Use HMAC-SHA256 with constant-time compare",
					rationale: "Prevents timing side channels on webhook validation",
					criteria: [0],
				},
			},
		}),
	});
	const out = await f.cmd(
		"attest 0 Verified HMAC signature rejection in staging",
	);
	assert.match(out, /Completed/);
	const memories = await f.r.brain.list();
	assert.ok(
		memories.some(
			(m) =>
				m.content.includes("HMAC-SHA256") || m.title.includes("HMAC-SHA256"),
		),
		"Attest completion must trigger experience consolidation into Project Brain",
	);
});

test("Track A: /ocpt memory add, verify, resolve, prune --apply and tool ops", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "ocpt-brain-ops-"));
	t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
	await mkdir(join(dir, "src"), { recursive: true });
	await writeFile(join(dir, "src", "auth.ts"), "export const v = 1;\n");

	const f = await fixture(t);
	f.host.location.directory = dir;

	// Manual add via slash command
	const addedText = await f.cmd(
		"memory add constraint Keep auth stateless :: Never store session cookies in memory",
	);
	assert.match(addedText, /Saved memory/);

	// Create a file-backed memory, mutate file to make it stale, then re-verify via tool and CLI
	const fileMem = await f.r.brain.add(
		{
			category: "architecture",
			title: "Auth module exports version constant",
			content: "src/auth.ts exports v constant used by middleware",
			files: ["src/auth.ts"],
			evidence: [
				{
					type: "file",
					reference: "src/auth.ts",
					provenance: "file",
					observedAt: new Date().toISOString(),
				},
			],
			status: "verified",
		},
		{ workspaceDir: dir },
	);
	await writeFile(join(dir, "src", "auth.ts"), "export const v = 2;\n");
	const staleIds = await f.r.brain.checkStaleness(dir);
	assert.ok(staleIds.includes(fileMem.memory.id));
	assert.equal((await f.r.brain.get(fileMem.memory.id))?.status, "stale");

	// Re-verify via ocpt action=memory op=verify
	const verifyReply = JSON.parse(
		(
			await f.call({
				action: "memory",
				data: JSON.stringify({
					op: "verify",
					id: fileMem.memory.id,
					note: "Checked v = 2 export",
				}),
			})
		).content,
	);
	assert.equal(verifyReply.status, "verified");

	// Create contradicting entries -> disputed -> resolve via /ocpt memory resolve
	const m1 = await f.r.brain.add({
		category: "decision",
		title: "Use PostgreSQL for billing ledger",
		content: "Always use PostgreSQL for billing ledger transactions",
		evidence: [
			{
				type: "user",
				reference: "ADR-1",
				provenance: "user",
				observedAt: new Date().toISOString(),
			},
		],
		status: "verified",
	});
	const m2 = await f.r.brain.add({
		category: "decision",
		title: "Avoid PostgreSQL for billing ledger",
		content: "Never use PostgreSQL for billing ledger transactions",
		evidence: [
			{
				type: "user",
				reference: "ADR-2",
				provenance: "user",
				observedAt: new Date().toISOString(),
			},
		],
		status: "verified",
	});
	assert.equal(m2.disputed, true);

	// Bulk prune --apply must skip disputed entries until explicitly resolved
	const dryApply = await f.cmd("memory prune --apply");
	assert.match(dryApply, /disputed/i);
	assert.ok(await f.r.brain.get(m1.memory.id));
	assert.ok(await f.r.brain.get(m2.memory.id));

	// Resolve dispute via CLI command
	const resolvedMsg = await f.cmd(
		`memory resolve ${m1.memory.id} ${m2.memory.id} Confirmed PostgreSQL in prod`,
	);
	assert.match(resolvedMsg, /Resolved dispute/);
	assert.equal((await f.r.brain.get(m1.memory.id))?.status, "verified");
	assert.equal((await f.r.brain.get(m2.memory.id))?.status, "rejected");

	// Now prune --apply removes the rejected entry cleanly
	const applied = await f.cmd("memory prune --apply");
	assert.match(applied, /Pruned 1 memory/);
	assert.equal(await f.r.brain.get(m2.memory.id), undefined);
});

test("Track A: /ocpt resolve unblocks specialist conflict & tool returns safe domain errors", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Refactor payment retries");

	// Safe actionable domain errors (never generic blind wall, never echoes secrets)
	await assert.rejects(
		() =>
			f.call({
				action: "update",
				data: JSON.stringify({
					plan: [
						{ label: "Check retries", depends: [], risk: "low" },
						{ label: "Check retries", depends: [0], risk: "low" },
					],
				}),
			}),
		/Duplicate milestone label/,
	);
	await assert.rejects(
		() => f.call({ action: "analyze", capability: "ArchGuard", data: "{}" }),
		/Enable the requested specialist first/,
	);

	// Create two conflicting specialist delegations
	const d1 = JSON.parse(
		(
			await f.call({
				action: "delegate",
				data: JSON.stringify({
					op: "plan",
					assignment: {
						role: "Architect",
						objective: "Evaluate retry backoff in src/retry.ts",
						scope: ["src/retry.ts"],
					},
				}),
			})
		).content,
	).delegation.task.id;
	const d2 = JSON.parse(
		(
			await f.call({
				action: "delegate",
				data: JSON.stringify({
					op: "plan",
					assignment: {
						role: "Reviewer",
						objective: "Review retry backoff in src/retry.ts",
						scope: ["src/retry.ts"],
					},
				}),
			})
		).content,
	).delegation.task.id;

	await f.call({
		action: "delegate",
		data: JSON.stringify({
			op: "complete",
			result: {
				taskId: d1,
				summary: "Must use exponential backoff in src/retry.ts",
				findings: ["Must enable exponential backoff in src/retry.ts"],
				evidence: ["src/retry.ts:12"],
				confidence: 0.9,
			},
		}),
	});
	await f.call({
		action: "delegate",
		data: JSON.stringify({
			op: "complete",
			result: {
				taskId: d2,
				summary: "Must avoid exponential backoff in src/retry.ts",
				findings: ["Never enable exponential backoff in src/retry.ts"],
				evidence: ["src/retry.ts:24"],
				confidence: 0.85,
			},
		}),
	});

	const listed = await f.cmd("resolve");
	assert.match(listed, /Unresolved specialist conflicts/);
	const resolved = await f.cmd(
		`resolve ${d1} ${d2} Use bounded exponential backoff with jitter cap`,
	);
	assert.match(
		resolved,
		/Resolved specialist conflict.*Remaining unresolved: 0/,
	);
});

test("Track A & C: expanded runners, Windows scope extraction, mutated paths, and custom verification/guardrail profiles", async (t) => {
	assert.equal(
		checkCommand("bash", { command: "cargo clippy --all-targets" }),
		true,
	);
	assert.equal(checkCommand("bash", { command: "go vet ./..." }), true);
	assert.equal(
		checkCommand("bash", { command: "uv run pytest tests\\auth_test.py" }),
		true,
	);
	assert.equal(checkCommand("bash", { command: "just test" }), true);
	assert.equal(checkCommand("bash", { command: "npx mypy src/" }), true);

	assert.deepEqual(extractCheckScope("node --test test\\brain.test.mjs"), [
		"test/brain.test.mjs",
	]);
	assert.deepEqual(extractCheckScope("cargo test --package billing"), [
		"billing",
	]);
	assert.deepEqual(extractCheckScope("pytest -k test_refund"), ["test_refund"]);
	assert.deepEqual(
		extractMutatedPaths("aft_edit", {
			old_path: "src/a.ts",
			new_path: "src/b.ts",
			file_paths: ["src/c.ts"],
		}),
		["src/a.ts", "src/b.ts", "src/c.ts"],
	);

	// Custom verification & guardrail profile in plugin options
	const f = await fixture(t, {
		verification: {
			extraChecks: [{ prefix: "scripts/custom-verify", category: "validate" }],
			sharedConfigPatterns: ["prisma/schema.prisma"],
		},
		guardrails: {
			allowHighImpact: ["git commit"],
			extraHighImpact: ["terraform apply"],
		},
	});
	assert.equal(
		checkCommand(
			"bash",
			{ command: "scripts/custom-verify --strict" },
			f.r.settings,
		),
		true,
	);
	assert.equal(
		highImpact("bash", { command: "git commit -m 'wip'" }, f.r.settings),
		false,
	);
	assert.equal(
		highImpact(
			"bash",
			{ command: "terraform apply -auto-approve" },
			f.r.settings,
		),
		true,
	);
});

test("Track B: task templates, /ocpt export handoff report, and Project Brain export/import round-trip", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "ocpt-export-"));
	t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));

	const f = await fixture(t);
	f.host.location.directory = dir;

	// Template intake
	const started = await f.cmd(
		"start --template bugfix Fix duplicate invoice charge",
	);
	assert.match(started, /Started/);
	const status = await f.cmd("status");
	assert.match(status, /Reproduce the bug/);
	assert.match(status, /TestMind/);

	// Inline & file handoff export
	const report = await f.cmd("export");
	assert.match(report, /# OCPT Task Report · Fix duplicate invoice charge/);
	assert.match(report, /## Milestones/);
	assert.match(report, /## Verification Evidence/);
	assert.match(report, /## AgentScope Telemetry/);

	const writeMsg = await f.cmd("export @handoff.md");
	assert.match(writeMsg, /Exported task report/);
	const diskReport = await readFile(join(dir, "handoff.md"), "utf8");
	assert.ok(diskReport.includes("Fix duplicate invoice charge"));

	// Seed Project Brain, export JSON & MD, clear, import back cleanly
	await f.cmd(
		"memory add decision Idempotency store :: Persist idempotency keys for 24h in Redis",
	);
	const mdExport = await f.cmd("memory export md");
	assert.match(mdExport, /# OCPT Project Brain Export/);
	assert.match(mdExport, /Idempotency store/);

	const jsonMsg = await f.cmd("memory export json @brain-backup.json");
	assert.match(jsonMsg, /Exported 1 Project Brain/);
	const listBefore = await f.r.brain.list();
	for (const m of listBefore) await f.r.brain.forget(m.id);
	assert.equal((await f.r.brain.list()).length, 0);

	const importMsg = await f.cmd("memory import @brain-backup.json");
	assert.match(importMsg, /1 added/);
	const listAfter = await f.r.brain.list();
	assert.equal(listAfter.length, 1);
	assert.equal(listAfter[0].title, "Idempotency store");
});

test("Track C & D: store archival, brainSearch RPC beyond recent cap, inspectTask RPC, and deeper specialists", async (t) => {
	const f = await fixture(t);

	// Create 4 closed tasks and archive keeping 2
	const ids = [];
	for (let i = 0; i < 4; i++) {
		await f.cmd(`start Task number ${i}`);
		ids.push(f.r.sessions.get("s").task.id);
		await f.cmd("stop");
	}
	const archiveOut = await f.cmd("history archive 2");
	assert.match(archiveOut, /Archived 2 completed\/closed task/);
	assert.equal((await f.store.load()).tasks.length, 2);
	assert.equal((await f.store.loadArchive()).length, 2);

	// inspectTask RPC can inspect an archived task seamlessly
	const archivedInspect = await f.rpc.inspectTask({
		sessionID: "s",
		taskId: ids[0],
	});
	assert.equal(archivedInspect.found, true);
	assert.match(archivedInspect.report, /Task number 0/);

	// brainSearch RPC searches full Project Brain with category & status filters
	await f.cmd(
		"memory add testing Fast unit runner :: Run node --test for sub-second feedback",
	);
	await f.cmd(
		"memory add constraint Zero polling :: Never start background setInterval timers",
	);
	const searchRes = await f.rpc.brainSearch({
		sessionID: "s",
		query: "setInterval",
		category: "constraint",
		status: "verified",
		limit: 10,
	});
	assert.equal(searchRes.total, 1);
	assert.equal(searchRes.results[0].title, "Zero polling");

	// Expanded ReviewPilot analyzer
	const diff = [
		"+++ b/src/api.ts",
		"@@ -1,0 +1,4 @@",
		"+const out = eval(userInput);",
		"+debugger;",
		"+const sql = `SELECT * FROM users WHERE id = $" + "{id}`;",
	].join("\n");
	const rev = analyzeReview({ diff });
	assert.ok(rev.findings.some((x) => x.issue.includes("dynamic code")));
	assert.ok(rev.findings.some((x) => x.issue.includes("debugger")));
	assert.ok(rev.findings.some((x) => x.issue.includes("SQL")));
	assert.deepEqual(rev.summary.sourceWithoutTests, ["src/api.ts"]);

	// Expanded ArchGuard analyzer (fan-in, instability, transitive impact set)
	const arch = analyzeArch({
		edges: [
			["ui", "service"],
			["service", "db"],
			["worker", "db"],
			["cli", "ui"],
		],
		changed: ["db"],
		limit: 1,
	});
	assert.deepEqual(arch.impacted, ["cli", "service", "ui", "worker"]);
	assert.ok(arch.hubs.some((h) => h.module === "db" && h.fanIn === 2));

	// Expanded TestMind analyzer (directory prefix & file stem matching)
	const tm = analyzeTests({
		changed: ["src/billing/invoice.ts", "src/utils/date.ts"],
		suites: [
			{ path: "test/billing.test.mjs", covers: ["src/billing/"] },
			{ path: "test/date.test.mjs", covers: ["date"] },
		],
	});
	assert.equal(tm.targeted.length, 2);
	assert.equal(tm.gaps.length, 0);
});
