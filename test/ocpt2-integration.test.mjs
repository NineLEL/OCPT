import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fixture, workspace } from "./fixture.mjs";

test("scenarios 1-5: thinking off/auto, complex Deep mode, competing hypotheses & rejection", async (t) => {
	// 1. Simple task with thinking disabled
	const fOff = await fixture(t, { thinking: { mode: "off" } });
	await fOff.cmd("start Rename helper variable");
	await fOff.context();
	const offStatus = JSON.parse((await fOff.call({ action: "status" })).content);
	assert.deepEqual(offStatus.contextPacket.cognitive.stages, [
		"understanding",
		"executing",
		"verifying",
	]);
	assert.equal(offStatus.contextPacket.delegation, undefined);

	// 2. Simple task with auto thinking stays lightweight
	const fAuto = await fixture(t, { thinking: { mode: "auto" } });
	await fAuto.cmd("start Rename internal variable count");
	await fAuto.context();
	const autoStatus = JSON.parse(
		(await fAuto.call({ action: "status" })).content,
	);
	assert.equal(autoStatus.contextPacket.cognitive.complexity.level, "trivial");
	assert.equal(autoStatus.contextPacket.cognitive.effectiveDepth, "balanced");
	assert.equal(autoStatus.contextPacket.delegation, undefined);

	// 3-5. Complex task activates Deep mode, tracks competing hypotheses and rejects incorrect one
	const fComplex = await fixture(t, {
		mode: "deep",
		thinking: { mode: "auto" },
	});
	await fComplex.cmd(
		'start {"objective":"Fix intermittent state synchronization crash across modules","criteria":["Reproduce crash","Fix root cause","Regression test passes","Typecheck passes"],"constraints":["Keep public API unchanged","No extra dependencies"]}',
	);
	await fComplex.context();
	const st1 = JSON.parse((await fComplex.call({ action: "status" })).content);
	assert.ok(
		["complex", "critical"].includes(
			st1.contextPacket.cognitive.complexity.level,
		),
	);
	assert.ok(st1.contextPacket.cognitive.stages.includes("hypothesizing"));
	assert.ok(st1.contextPacket.cognitive.critiqueChecklist?.length > 0);

	// Add competing hypotheses
	await fComplex.call({
		action: "update",
		data: JSON.stringify({
			cognitive: {
				phase: "hypothesizing",
				hypothesis: {
					id: "H1",
					claim: "Stale timer fires after teardown",
					confidence: 0.6,
					evidence: ["Timer callback seen in stack trace"],
					status: "investigating",
				},
			},
		}),
	});
	await fComplex.call({
		action: "update",
		data: JSON.stringify({
			cognitive: {
				hypothesis: {
					id: "H2",
					claim: "Shared state mutated concurrently",
					confidence: 0.8,
					evidence: ["Two writers touch state map"],
					status: "confirmed",
				},
			},
		}),
	});
	// Reject H1
	await fComplex.call({
		action: "update",
		data: JSON.stringify({
			cognitive: {
				hypothesis: {
					id: "H1",
					claim: "Stale timer fires after teardown",
					confidence: 0.1,
					evidence: ["Timer is cleared synchronously before teardown"],
					status: "rejected",
				},
				nextAction: "Serialize state map mutations",
			},
		}),
	});

	const thinkOut = await fComplex.cmd("think");
	assert.match(
		thinkOut,
		/Hypotheses: 2 \(1 confirmed, 0 unresolved, 1 rejected\)/,
	);
	assert.match(thinkOut, /Serialize state map mutations/);

	// Toggle thinking mode via /ocpt think off|auto
	assert.equal(await fComplex.cmd("think off"), "Thinking mode: off");
	assert.equal(await fComplex.cmd("think auto"), "Thinking mode: auto");
});

test("scenarios 6-8: cognitive state recovers after compaction, restart, and model switch", async (t) => {
	const store = await workspace(t);
	const f = await fixture(t, {}, store);
	await f.cmd("start Refactor persistence subsystem");
	await f.context();
	await f.call({
		action: "update",
		data: JSON.stringify({
			cognitive: {
				phase: "deciding",
				hypothesis: {
					id: "H1",
					claim: "Lock contention on writes",
					confidence: 0.9,
					evidence: ["Bench p95 spikes"],
					status: "confirmed",
				},
				decision: {
					id: "D1",
					choice: "Separate memory lock from task lock",
					alternatives: ["Single global lock"],
					rationale: "Eliminates cross-store contention",
					consequences: ["Two lock directories"],
				},
				openQuestion: "Should backup retention stay at 1?",
				nextAction: "Implement separate lock path",
			},
		}),
	});

	// 6. Context compaction (empty messages) triggers fresh handoff
	const compacted = await f.context({ messages: [] });
	assert.match(compacted.messages.at(-1).content[0].text, /action=status/);

	// 8. Model switch triggers fresh handoff
	await f.call({ action: "status" });
	const switched = await f.context({
		messages: [],
		model: { providerID: "other", id: "model-b" },
	});
	assert.match(switched.messages.at(-1).content[0].text, /action=status/);

	// 7. Application restart recovers cognitive state intact
	f.close();
	const restarted = await fixture(t, {}, store);
	await restarted.cmd("resume");
	await restarted.context();
	const recovered = JSON.parse(
		(await restarted.call({ action: "status" })).content,
	);
	assert.equal(recovered.contextPacket.cognitive.phase, "deciding");
	assert.equal(recovered.contextPacket.cognitive.hypotheses[0].id, "H1");
	assert.equal(recovered.contextPacket.cognitive.decisions[0].id, "D1");
	assert.equal(
		recovered.contextPacket.cognitive.nextAction,
		"Implement separate lock path",
	);
});

test("scenarios 9-10 & 20: Project Brain retrieval, staleness detection, consolidation, and workspace isolation", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "ocpt-ws-"));
	t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
	const targetFile = join(dir, "rounding.ts");
	await writeFile(targetFile, "export const round = (n) => Math.round(n);\n");

	const storeA = await workspace(t);
	const f = await fixture(t, {}, storeA);
	f.host.location.directory = dir;

	const past = new Date(Date.now() - 30_000).toISOString();
	const added = JSON.parse(
		(
			await f.call({
				action: "memory",
				data: JSON.stringify({
					op: "add",
					entry: {
						category: "known_issue",
						title: "Invoice rounding fails for half-cents",
						content: "rounding.ts uses Math.round instead of banker rounding",
						tags: ["invoice", "rounding"],
						evidence: [
							{ type: "file", reference: "rounding.ts", observedAt: past },
						],
						status: "verified",
					},
				}),
			})
		).content,
	);
	assert.equal(added.memory.status, "verified");

	// /ocpt memory commands work
	assert.match(await f.cmd("memory"), /Project Brain · 1\/256/);
	assert.match(await f.cmd("memory search invoice"), /Invoice rounding/);
	assert.match(await f.cmd(`memory show ${added.memory.id}`), /rounding\.ts/);

	// Start task referencing invoice rounding -> context packet includes Project Brain memory
	await f.cmd("start Fix invoice rounding bug");
	await f.context();
	const st = JSON.parse((await f.call({ action: "status" })).content);
	assert.equal(st.contextPacket.projectMemory.length, 1);
	assert.equal(st.contextPacket.projectMemory[0].id, added.memory.id);

	// 10. Modify file -> staleness detected
	const future = new Date(Date.now() + 5_000);
	await utimes(targetFile, future, future);
	const pruneOut = await f.cmd("memory prune");
	assert.match(pruneOut, /Stale evidence/);

	// 20. Workspace isolation
	const storeB = await workspace(t);
	const fOther = await fixture(t, {}, storeB);
	assert.match(await fOther.cmd("memory"), /Project Brain is empty/);
});

test("scenarios 11-17: CodeGraph, AFT, Magic Context, native delegation, fallback, conflicts, interruption", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "ocpt-cg-"));
	t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
	await mkdir(join(dir, ".codegraph"));

	const f = await fixture(t, { mode: "deep" });
	f.host.location.directory = dir;

	await f.cmd(
		'start {"objective":"Refactor cache subsystem architecture","criteria":["Design reviewed","Tests pass"],"constraints":["Keep API"]}',
	);
	await f.context({
		tools: {
			ocpt: { input: {} },
			codegraph_explore: {
				input: { properties: { projectPath: {}, query: {} } },
			},
			aft_search: { input: { properties: { query: {} } } },
			aft_inspect: { input: { properties: {} } },
			ctx_search: { input: { properties: { query: {} } } },
			ctx_memory: { input: { properties: { action: {}, content: {} } } },
			subagent: { input: { properties: { prompt: {} } } },
		},
	});

	// /ocpt capabilities reflects detected integrations
	const capsOut = await f.cmd("capabilities");
	assert.match(capsOut, /CodeGraph: available/);
	assert.match(capsOut, /AFT: available/);
	assert.match(capsOut, /Magic Context: available/);
	assert.match(capsOut, /Native Delegation: subagent/);

	// 14. Plan two delegations via single ocpt dispatcher
	const dArch = JSON.parse(
		(
			await f.call({
				action: "delegate",
				data: JSON.stringify({
					op: "plan",
					assignment: {
						role: "Architect",
						objective: "Evaluate cache invalidation design",
					},
				}),
			})
		).content,
	);
	assert.equal(dArch.nativeTool, "subagent");
	assert.match(dArch.prompt, /Delegate via native OpenCode tool `subagent`/);

	const dRev = JSON.parse(
		(
			await f.call({
				action: "delegate",
				data: JSON.stringify({
					op: "plan",
					assignment: {
						role: "Reviewer",
						objective: "Review cache invalidation risks",
					},
				}),
			})
		).content,
	);

	// 16. Conflicting specialist findings detected
	await f.call({
		action: "delegate",
		data: JSON.stringify({
			op: "complete",
			result: {
				taskId: dArch.delegation.task.id,
				summary: "Flush entire cache on write",
				evidence: ["src/cache.ts:10"],
				recommendations: ["Flush entire cache synchronously on every write"],
			},
		}),
	});
	const revDone = JSON.parse(
		(
			await f.call({
				action: "delegate",
				data: JSON.stringify({
					op: "complete",
					result: {
						taskId: dRev.delegation.task.id,
						summary: "Full flush regresses latency",
						evidence: ["src/cache.ts:44"],
						recommendations: [
							"Do not flush entire cache synchronously on write",
						],
						risks: ["High latency spike under write load"],
					},
				}),
			})
		).content,
	);
	assert.equal(revDone.conflicts.length, 1);

	// 17. Worker interruption reconciles running worker to interrupted
	const dTest = JSON.parse(
		(
			await f.call({
				action: "delegate",
				data: JSON.stringify({
					op: "plan",
					assignment: {
						role: "Tester",
						objective: "Run regression suite",
					},
				}),
			})
		).content,
	);
	await f.cmd("pause");
	assert.equal(
		f.task().delegations.find((d) => d.task.id === dTest.delegation.task.id)
			?.status,
		"interrupted",
	);

	// 15. Graceful fallback when native delegation is unavailable
	const fNoDel = await fixture(t);
	await fNoDel.cmd("start Refactor payment module");
	await fNoDel.context({ tools: { ocpt: { input: {} } } });
	assert.match(
		await fNoDel.cmd("capabilities"),
		/Native Delegation: unavailable \(single-agent fallback\)/,
	);
});

test("scenarios 18-19: verification invalidation after edits, completion consolidation, and budget exhaustion", async (t) => {
	const f = await fixture(t, { maxUncachedInput: 5000 });
	await f.cmd("start Fix parser edge case");
	await f.context();

	await f.call({
		action: "update",
		data: JSON.stringify({
			cognitive: {
				phase: "verifying",
				decision: {
					id: "D1",
					choice: "Guard empty token stream before peek",
					alternatives: ["Throw on empty input"],
					rationale: "Matches existing parser contract",
					consequences: ["Empty input returns empty AST"],
				},
			},
		}),
	});

	// Simulate passing test check -> earns proof receipt
	await f.hooks["execute.before"]({
		sessionID: "s",
		id: "chk-1",
		tool: "bash",
		input: { command: "npm test" },
	});
	await f.hooks["execute.after"]({
		sessionID: "s",
		id: "chk-1",
		tool: "bash",
		input: { command: "npm test" },
		status: "completed",
		result: { content: "5 tests passed\n", metadata: { exitCode: 0 } },
	});
	assert.equal(f.task().proofs.length, 1);

	// 18. Mutating edit invalidates prior proof receipts
	await f.hooks["execute.before"]({
		sessionID: "s",
		id: "edit-1",
		tool: "edit",
		input: { path: "src/parser.ts" },
	});
	await f.hooks["execute.after"]({
		sessionID: "s",
		id: "edit-1",
		tool: "edit",
		input: { path: "src/parser.ts" },
		status: "completed",
		result: { content: "ok" },
	});
	assert.equal(f.task().proofs.length, 0);

	// Fresh test check -> verify criterion -> task completes -> consolidates decision into Project Brain
	await f.hooks["execute.before"]({
		sessionID: "s",
		id: "chk-2",
		tool: "bash",
		input: { command: "npm test" },
	});
	await f.hooks["execute.after"]({
		sessionID: "s",
		id: "chk-2",
		tool: "bash",
		input: { command: "npm test" },
		status: "completed",
		result: { content: "5 tests passed\n", metadata: { exitCode: 0 } },
	});
	const proofId = f.task().proofs[0].id;
	const done = JSON.parse(
		(
			await f.call({
				action: "update",
				data: JSON.stringify({
					criterion: 0,
					proof: proofId,
					summary: "5 parser tests passed",
				}),
			})
		).content,
	);
	assert.equal(done.status, "COMPLETED");

	// Consolidated decision should now exist in Project Brain as verified
	const brainHits = await f.r.brain.search("Guard empty token stream");
	assert.equal(brainHits.length, 1);
	assert.equal(brainHits[0].memory.status, "verified");

	// 19. Resource budget exhaustion blocks further continuation
	const fBudget = await fixture(t, { maxUncachedInput: 1000 });
	await fBudget.cmd("start Large investigation");
	await fBudget.context();
	fBudget.r.measure("s", 1, {
		input: 1200,
		output: 50,
		read: 0,
		write: 0,
		cost: 0.01,
	});
	await fBudget.r.session("s").metering;
	await fBudget.idle();
	assert.equal(fBudget.task().status, "BLOCKED");
	assert.match(fBudget.task().waiting?.reason ?? "", /budget reached/i);
});
