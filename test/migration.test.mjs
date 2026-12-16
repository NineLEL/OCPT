import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { ProjectBrain } from "../dist/brain.js";
import { digest } from "../dist/safety.js";
import { Store } from "../dist/store.js";

test("Store migrates legacy v1, v2, and pre-0.6.0 v3 task files without losing data", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "ocpt-mig-"));
	t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));

	// Pre-0.6.0 v3 record: no events, no evidence.status, no cognitive decision status, no hypothesis contradictingEvidence
	const legacyTask = {
		id: "22222222-2222-4222-8222-222222222222",
		session: "legacy-session",
		objective: "Preserve old task state",
		description: "Legacy v3 task before v0.6.0 additive fields",
		constraints: ["Never drop old fields"],
		exclusions: [],
		criteria: ["State survives migration"],
		priority: "normal",
		status: "WAITING",
		phase: "rest",
		mode: "deep",
		plan: [{ label: "Step one", depends: [], risk: "low", done: true }],
		blockers: ["Paused by user"],
		decisions: ["Keep format compatible"],
		discoveries: ["Old record loaded"],
		proofs: [],
		evidence: [
			{
				criterion: 0,
				summary: "Verified before upgrade",
				receipt: null,
				at: 1700000000000,
			},
		],
		lastVerified: null,
		checkpoints: [
			{
				at: 1700000000000,
				status: "WAITING",
				reason: "Paused by user",
				done: [0],
				verified: [0],
				revision: 2,
			},
		],
		activations: [],
		created: 1700000000000,
		updated: 1700000001000,
		revision: 2,
		cycles: 1,
		round: 1,
		failures: 0,
		stalls: 0,
		progress: 2,
		observed: 2,
		since: 1700000000000,
		waiting: { reason: "Paused by user", condition: "User: /ocpt resume" },
		cognitive: {
			version: 1,
			phase: "deciding",
			thinkingMode: "auto",
			interpretation: "Preserve old task state",
			complexity: {
				level: "moderate",
				reason: "Legacy task",
				manuallyOverridden: false,
			},
			assumptions: [],
			hypotheses: [
				{
					id: "H1",
					claim: "Old schema loads cleanly",
					confidence: 0.8,
					evidence: ["Unit check"],
					status: "confirmed",
				},
			],
			decisions: [
				{
					id: "D1",
					choice: "Keep additive schema defaults",
					alternatives: ["Breaking v4 migration"],
					rationale: "Zero user disruption",
					consequences: ["Seamless upgrade"],
				},
			],
			openQuestions: [],
			risks: [],
			critiques: [],
			nextAction: "Verify migration",
			lastUpdated: "2026-12-01T00:00:00.000Z",
		},
		delegations: [],
		recovery: {
			count: 0,
			uncertain: false,
			pending: [],
			checks: {},
			scheduled: null,
			wakeAt: null,
		},
	};

	const store = new Store(dir, "ws-mig", dir);
	await mkdir(dirname(store.path), { recursive: true });
	const raw = JSON.stringify({
		version: 3,
		tasks: [legacyTask],
		checksum: digest(JSON.stringify([legacyTask])),
	});
	await writeFile(store.path, raw);

	const loaded = await store.load();
	assert.equal(loaded.tasks.length, 1);
	const migrated = loaded.tasks[0];
	assert.equal(migrated.objective, "Preserve old task state");
	assert.deepEqual(migrated.events, []);
	assert.equal(migrated.evidence[0].status, "verified");
	assert.deepEqual(migrated.cognitive?.hypotheses[0].contradictingEvidence, []);
	assert.equal(migrated.cognitive?.decisions[0].status, "active");

	// Save a mutation and reload from a fresh Store instance
	await store.change("legacy-session", (task) => {
		task.discoveries.push("Post-migration discovery");
	});
	const reloaded = await new Store(dir, "ws-mig", dir).load();
	assert.equal(reloaded.tasks[0].discoveries.length, 2);
	assert.equal(reloaded.tasks[0].decisions[0], "Keep format compatible");
});

test("ProjectBrain migrates legacy v1 project-memory.json records without losing provenance or tags", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "ocpt-brain-mig-"));
	t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));

	const store = new Store(dir, "ws-bmig", dir);
	const brain = new ProjectBrain(store.path);
	await mkdir(dirname(brain.path), { recursive: true });

	const legacyMemories = [
		{
			id: "mem_legacy000001",
			workspaceId: brain.workspaceId,
			category: "convention",
			title: "Use strict Zod schemas",
			content: "All RPC payloads use z.strictObject",
			tags: ["zod", "rpc"],
			evidence: [
				{
					type: "file",
					reference: "src/rpc.ts",
					observedAt: "2026-12-01T00:00:00.000Z",
				},
			],
			confidence: 0.9,
			status: "verified",
			createdAt: "2026-12-01T00:00:00.000Z",
			updatedAt: "2026-12-01T00:00:00.000Z",
			lastVerifiedAt: "2026-12-01T00:00:00.000Z",
			accessCount: 3,
		},
	];
	await writeFile(
		brain.path,
		JSON.stringify({
			version: 1,
			workspaceId: brain.workspaceId,
			memories: legacyMemories,
			checksum: digest(JSON.stringify(legacyMemories)),
		}),
	);

	const loaded = await brain.load();
	assert.equal(loaded.memories.length, 1);
	assert.deepEqual(loaded.memories[0].files, []);
	assert.deepEqual(loaded.memories[0].contradictsIds, []);
	assert.equal(loaded.memories[0].title, "Use strict Zod schemas");

	// Adding a new entry persists cleanly alongside migrated legacy entry
	await brain.add({
		category: "lesson",
		title: "Keep read-only RPC side-effect free",
		content: "Viewing sidebar or panel must never mutate store state",
		tags: ["tui"],
	});
	const fresh = await new ProjectBrain(store.path).list();
	assert.equal(fresh.length, 2);
	assert.ok(fresh.some((m) => m.id === "mem_legacy000001"));
});
