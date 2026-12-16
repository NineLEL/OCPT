import assert from "node:assert/strict";
import test from "node:test";
import { options } from "../dist/config.js";
import {
	completeDelegation,
	createDelegation,
	detectConflicts,
	reconcileInterruptedDelegations,
	retryDelegation,
	selectSpecialists,
} from "../dist/delegation.js";

test("specialist selection skips trivial/simple tasks and adapts to complex/critical signals", () => {
	const cfg = options.parse({}).delegation;

	assert.deepEqual(
		selectSpecialists({
			objective: "Rename variable",
			complexity: "trivial",
			mode: "balanced",
			config: cfg,
		}),
		[],
	);
	assert.deepEqual(
		selectSpecialists({
			objective: "Update help string",
			complexity: "simple",
			mode: "deep",
			config: cfg,
		}),
		[],
	);

	const secRoles = selectSpecialists({
		objective: "Audit authentication permission boundary and fix bypass",
		complexity: "critical",
		mode: "maximum",
		config: cfg,
	});
	assert.ok(secRoles.includes("Explorer"));
	assert.ok(secRoles.includes("Security"));
	assert.ok(secRoles.includes("Reviewer"));
	assert.ok(secRoles.includes("Tester"));

	const perfRoles = selectSpecialists({
		objective: "Fix memory allocation bottleneck in parser",
		complexity: "complex",
		mode: "deep",
		config: cfg,
	});
	assert.ok(perfRoles.includes("Optimizer"));
});

test("delegation enforces write scopes, concurrency limits, evidence requirements, and read-only contracts", () => {
	const cfg = options.parse({
		delegation: {
			maxConcurrentWorkers: 2,
			maxWorkersPerObjective: 3,
			maxRetriesPerWorker: 1,
			allowParallelImplementations: false,
			requireEvidence: true,
		},
	}).delegation;

	const records = [];

	// Implementer without scope is rejected
	assert.throws(
		() =>
			createDelegation(
				records,
				{ role: "Implementer", objective: "Edit auth module" },
				cfg,
			),
		/explicit write scope/,
	);

	const d1 = createDelegation(
		records,
		{ role: "Explorer", objective: "Trace auth flow", scope: ["src/auth"] },
		cfg,
	);
	records.push(d1);

	// Duplicate active delegation rejected
	assert.throws(
		() =>
			createDelegation(
				records,
				{ role: "Explorer", objective: "Trace auth flow", scope: ["src/auth"] },
				cfg,
			),
		/Duplicate active delegation/,
	);

	const d2 = createDelegation(
		records,
		{
			role: "Implementer",
			objective: "Fix token check",
			scope: ["src/auth/check.ts"],
		},
		cfg,
	);
	records.push(d2);

	// Concurrent limit reached (2)
	assert.throws(
		() =>
			createDelegation(
				records,
				{ role: "Reviewer", objective: "Review auth changes" },
				cfg,
			),
		/Concurrent worker limit/,
	);

	// Completing without evidence fails when requireEvidence=true
	assert.throws(
		() =>
			completeDelegation(
				records,
				{ taskId: d1.task.id, summary: "Looks good", evidence: [] },
				cfg,
			),
		/requires at least one concrete evidence/,
	);

	// Read-only role reporting changedFiles fails
	assert.throws(
		() =>
			completeDelegation(
				records,
				{
					taskId: d1.task.id,
					summary: "Edited file",
					evidence: ["src/auth/check.ts:12"],
					changedFiles: ["src/auth/check.ts"],
				},
				cfg,
			),
		/read-only/,
	);

	// Valid completion
	completeDelegation(
		records,
		{
			taskId: d1.task.id,
			summary: "Traced token check path",
			findings: ["Token check skips expiry on cached sessions"],
			evidence: ["src/auth/check.ts:42"],
			recommendations: ["Validate expiry before returning cached session"],
		},
		cfg,
	);
	assert.equal(d1.status, "completed");

	// Interruption reconciliation + bounded retry
	const interrupted = reconcileInterruptedDelegations(records);
	assert.equal(interrupted, 1);
	assert.equal(d2.status, "interrupted");

	retryDelegation(records, d2.task.id, cfg);
	assert.equal(d2.status, "running");
	assert.equal(d2.retries, 1);

	reconcileInterruptedDelegations(records);
	assert.throws(
		() => retryDelegation(records, d2.task.id, cfg),
		/retry limit reached/,
	);
});

test("conflict detection flags opposing specialist conclusions and reviewer risks", () => {
	const cfg = options.parse({}).delegation;
	const records = [];
	const arch = createDelegation(
		records,
		{ role: "Architect", objective: "Design cache invalidation" },
		cfg,
	);
	records.push(arch);
	const rev = createDelegation(
		records,
		{ role: "Reviewer", objective: "Review cache invalidation design" },
		cfg,
	);
	records.push(rev);

	completeDelegation(
		records,
		{
			taskId: arch.task.id,
			summary: "Use global cache clear on write",
			evidence: ["src/cache.ts:10"],
			recommendations: ["Clear global cache synchronously on every write"],
		},
		cfg,
	);
	completeDelegation(
		records,
		{
			taskId: rev.task.id,
			summary: "Global cache clear causes contention",
			evidence: ["src/cache.ts:45"],
			recommendations: ["Do not clear global cache synchronously on write"],
			risks: ["High latency under concurrent writes"],
		},
		cfg,
	);

	const conflicts = detectConflicts(records);
	assert.equal(conflicts.length, 1);
	assert.deepEqual(conflicts[0].roles, ["Architect", "Reviewer"]);
});
