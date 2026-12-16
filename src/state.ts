import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
	applyCognitiveUpdate,
	cognitiveStateSchema,
	cognitiveUpdateSchema,
	createCognitiveState,
} from "./cognitive.js";
import { capability, mode, modes, type Options } from "./config.js";
import {
	delegationRecordSchema,
	reconcileInterruptedDelegations,
} from "./delegation.js";
import { digest, fact, facts, sensitive } from "./safety.js";
import { budgetStop, emptyUsage, usageSchema } from "./usage.js";

export { digest, fact };
export const specText = z
	.string()
	.trim()
	.min(1)
	.max(32000)
	.refine(
		(text) => !sensitive.test(text) && !text.includes("\0"),
		"Remove credentials or opaque data",
	);
export const specSchema = z.strictObject({
	kind: z.enum(["inline", "file", "issue", "capture"]),
	source: fact.optional(),
	hash: z.string().regex(/^[a-f0-9]{64}$/),
	text: specText,
	sections: z.array(fact).min(1).max(32),
	changed: z.boolean().default(false),
});
const n = z.int().nonnegative();
const state = z.enum([
	"CREATED",
	"PLANNING",
	"IN_PROGRESS",
	"VERIFYING",
	"WAITING",
	"BLOCKED",
	"COMPLETED",
	"FAILED",
	"CANCELLED",
]);
type Status = z.infer<typeof state>;
const step = z.strictObject({
	label: fact,
	depends: z.array(n).max(24),
	risk: z.enum(["low", "medium", "high"]),
	done: z.boolean(),
});
const receipt = z.strictObject({
	id: z.uuid(),
	tool: z.string().regex(/^[\w.-]{1,64}$/),
	at: n,
	proof: z.string().regex(/^[a-f0-9]{64}$/),
	check: z
		.enum(["build", "typecheck", "lint", "validate", "check", "test"])
		.optional(),
});
const evidence = z.strictObject({
	criterion: n,
	summary: fact,
	receipt: receipt.nullable(),
	at: n,
});
const checkpoint = z.strictObject({
	at: n,
	status: state,
	reason: fact,
	done: z.array(n),
	verified: z.array(n),
	revision: n,
});
export const activation = z.strictObject({
	name: capability,
	at: n,
	reason: z.enum(["manual", "intent", "preference", "disabled", "expired"]),
});
export const schema = z.strictObject({
	id: z.uuid(),
	session: z.string().regex(/^[\w-]{1,160}$/),
	objective: fact,
	spec: specSchema.optional(),
	usage: usageSchema.default(emptyUsage),
	strategy: z
		.strictObject({
			changes: n,
			reason: fact.optional(),
			last: fact.optional(),
			deferred: n.optional(),
		})
		.default(() => ({ changes: 0 })),
	description: fact,
	constraints: facts,
	exclusions: facts,
	criteria: facts.min(1),
	priority: z.enum(["low", "normal", "high"]),
	status: state,
	phase: z.enum([
		"plan",
		"act",
		"observe",
		"evaluate",
		"checkpoint",
		"rest",
		"finish",
	]),
	mode,
	plan: z.array(step).max(24),
	blockers: facts,
	decisions: facts,
	discoveries: facts,
	proofs: z.array(receipt).max(12),
	evidence: z.array(evidence),
	lastVerified: checkpoint.nullable(),
	checkpoints: z.array(checkpoint).max(32),
	activations: z.array(activation).max(32),
	created: n,
	updated: n,
	revision: n,
	cycles: n,
	round: n,
	failures: n,
	stalls: n,
	progress: n,
	observed: n,
	since: n,
	waiting: z.strictObject({ reason: fact, condition: fact }).nullable(),
	cognitive: cognitiveStateSchema.optional(),
	delegations: z.array(delegationRecordSchema).max(20).default([]),
	recovery: z.strictObject({
		count: n,
		uncertain: z.boolean(),
		pending: z.array(z.string().regex(/^[a-f0-9]{64}$/)),
		// Pending digest -> still eligible. Untyped v0.1.0 calls count as mutations.
		checks: z
			.record(z.string().regex(/^[a-f0-9]{64}$/), z.boolean())
			.default({}),
		scheduled: z
			.string()
			.regex(/^[\w-]+$/)
			.nullable(),
		wakeAt: n.nullable(),
	}),
});
export type Task = z.infer<typeof schema>;
export const startInput = z.strictObject({
	objective: fact,
	description: fact.optional(),
	criteria: facts.min(1).optional(),
	constraints: facts.optional(),
	exclusions: facts.optional(),
	priority: schema.shape.priority.optional(),
});
export function create(
	session: string,
	input: unknown,
	settings: Options,
): Task {
	const x = startInput.parse(input),
		now = Date.now();
	if (JSON.stringify(x).length > 4600)
		throw Error("Condense scope to 4600 characters");
	const criteria = x.criteria ?? [x.objective];
	const constraints = x.constraints ?? [];
	const exclusions = x.exclusions ?? [];
	const priority = x.priority ?? "normal";
	const cognitive = settings.thinking.persistWorkingMemory
		? createCognitiveState(
				{
					objective: x.objective,
					description: x.description,
					criteria,
					constraints,
					exclusions,
					priority,
				},
				settings,
			)
		: undefined;
	const task = schema.parse({
		id: randomUUID(),
		session,
		objective: x.objective,
		description: x.description ?? x.objective,
		constraints,
		exclusions,
		criteria,
		priority,
		status: "CREATED",
		phase: "plan",
		mode: settings.mode,
		plan: [],
		blockers: [],
		decisions: [],
		discoveries: [],
		proofs: [],
		evidence: [],
		lastVerified: null,
		checkpoints: [],
		activations: [],
		created: now,
		updated: now,
		revision: 0,
		cycles: 0,
		round: 0,
		failures: 0,
		stalls: 0,
		progress: 0,
		observed: 0,
		since: now,
		waiting: null,
		cognitive,
		delegations: [],
		recovery: {
			count: 0,
			uncertain: false,
			pending: [],
			scheduled: null,
			wakeAt: null,
		},
	});
	transition(task, "PLANNING");
	savePoint(task, "Objective accepted");
	return task;
}
const edges: Record<Status, Status[]> = {
	CREATED: ["PLANNING", "CANCELLED"],
	PLANNING: [
		"IN_PROGRESS",
		"VERIFYING",
		"WAITING",
		"BLOCKED",
		"FAILED",
		"CANCELLED",
	],
	IN_PROGRESS: ["VERIFYING", "WAITING", "BLOCKED", "FAILED", "CANCELLED"],
	VERIFYING: [
		"IN_PROGRESS",
		"COMPLETED",
		"WAITING",
		"BLOCKED",
		"FAILED",
		"CANCELLED",
	],
	WAITING: ["IN_PROGRESS", "BLOCKED", "CANCELLED"],
	BLOCKED: ["IN_PROGRESS", "WAITING", "CANCELLED"],
	COMPLETED: [],
	FAILED: [],
	CANCELLED: [],
};
export function terminal(t: Task) {
	return !edges[t.status].length;
}
export function running(t: Task) {
	return !terminal(t) && !t.waiting;
}
export function covered(t: Task) {
	return (
		!t.recovery.uncertain &&
		!t.recovery.pending.length &&
		t.plan.every((s) => s.done) &&
		t.criteria.every((_, i) => t.evidence.some((e) => e.criterion === i))
	);
}
function transition(t: Task, status: Status) {
	if (
		!edges[t.status].includes(status) ||
		(status === "COMPLETED" && !covered(t))
	)
		throw Error("Invalid transition or insufficient verification");
	t.status = status;
	t.phase =
		status === "PLANNING"
			? "plan"
			: status === "IN_PROGRESS"
				? "act"
				: status === "VERIFYING"
					? "evaluate"
					: terminal(t)
						? "finish"
						: "rest";
}
export function savePoint(t: Task, reason: string) {
	const point = {
		at: Date.now(),
		reason,
		status: t.status,
		done: t.plan.flatMap((x, i) => (x.done ? [i] : [])),
		verified: t.evidence.map((e) => e.criterion),
		revision: t.revision,
	};
	t.checkpoints = [...t.checkpoints.slice(-31), point];
	return point;
}
export function rest(
	t: Task,
	reason: string,
	condition = "User: /ocpt resume",
	blocked = false,
) {
	if (terminal(t)) return;
	const status = blocked ? "BLOCKED" : "WAITING";
	if (t.status !== status) transition(t, status);
	reconcileInterruptedDelegations(t.delegations);
	t.waiting = { reason, condition };
	t.blockers = [reason];
	savePoint(t, reason);
}
export function resume(t: Task, session: string) {
	if (terminal(t)) throw Error("Task closed");
	if (t.spec?.changed) throw Error("Changed specification requires amendment");
	if (t.session !== session) t.usage.sequence = null;
	t.proofs = [];
	if (t.recovery.pending.length) {
		t.recovery.uncertain = true;
		t.recovery.pending = [];
		t.recovery.checks = {};
		invalidate(t);
	}
	if (t.status !== "IN_PROGRESS") transition(t, "IN_PROGRESS");
	t.session = session;
	t.waiting = null;
	t.blockers = [];
	t.recovery.count++;
	t.since = Date.now();
	t.round = 0;
	t.stalls = 0;
	t.failures = 0;
	t.observed = t.progress;
	savePoint(t, "Resumed; reconcile unfinished work before retry");
}
export function close(t: Task, failed = false) {
	transition(t, failed ? "FAILED" : "CANCELLED");
	t.waiting = null;
	savePoint(t, t.status);
}
export function invalidate(t: Task) {
	t.proofs = [];
	t.evidence = [];
	for (const key of Object.keys(t.recovery.checks))
		t.recovery.checks[key] = false;
	t.lastVerified = null;
}
export function beginVerification(t: Task) {
	if (
		t.spec?.changed ||
		!running(t) ||
		t.recovery.uncertain ||
		t.recovery.pending.length ||
		t.plan.some((s) => !s.done)
	)
		throw Error("Resolve pending work before verifying");
	if (t.status !== "VERIFYING") transition(t, "VERIFYING");
}
export function verify(
	t: Task,
	index: number,
	summary: string,
	proof?: string,
) {
	const receipt = proof ? t.proofs.find((x) => x.id === proof) : null;
	if (
		!t.criteria[index] ||
		receipt === undefined ||
		t.evidence.some(
			(e) => e.criterion === index || (proof && e.receipt?.id === proof),
		)
	)
		throw Error("Need an outstanding criterion and a fresh successful check");
	beginVerification(t);
	t.evidence.push({
		criterion: index,
		summary: fact.parse(summary),
		at: Date.now(),
		receipt,
	});
	t.progress++;
	if (covered(t)) transition(t, "COMPLETED");
	t.lastVerified = savePoint(t, "Criterion verified");
}
export const updateInput = z.strictObject({
	strategy: fact.optional(),
	plan: z
		.array(step.omit({ done: true }))
		.min(1)
		.max(24)
		.optional(),
	done: n.optional(),
	decision: fact.optional(),
	discovery: fact.optional(),
	wait: fact.optional(),
	condition: fact.optional(),
	blocked: fact.optional(),
	reconciled: fact.optional(),
	criterion: n.optional(),
	proof: z.uuid().optional(),
	summary: fact.optional(),
	cognitive: cognitiveUpdateSchema.optional(),
});
export function update(t: Task, value: unknown, maxHypotheses = 5) {
	if (!running(t)) throw Error("No running task");
	const x = updateInput.parse(value);
	if (x.reconciled) {
		if (t.recovery.pending.length || !t.recovery.uncertain)
			throw Error("No interrupted action to reconcile");
		t.recovery.uncertain = false;
		t.discoveries.push(x.reconciled);
		savePoint(t, "Outcome inspected");
	}
	if (x.strategy && !x.plan)
		throw Error("Supply the revised plan with the strategy");
	if (x.plan) {
		if (JSON.stringify(x.plan).length > 3600)
			throw Error("Condense milestones to 3600 characters");
		if (
			x.plan.some((s, i) => s.depends.some((d) => d >= i)) ||
			t.plan.some(
				(s, i) =>
					s.done &&
					JSON.stringify(x.plan?.[i]) !==
						JSON.stringify({
							label: s.label,
							depends: s.depends,
							risk: s.risk,
						}),
			)
		)
			throw Error(
				"Use earlier dependency indices and preserve completed steps",
			);
		const revised = x.plan.map((s, i) => ({
			...s,
			done: t.plan[i]?.done ?? false,
		}));
		if (JSON.stringify(revised) !== JSON.stringify(t.plan)) {
			if (!t.plan.length) t.progress++;
			else {
				t.strategy.changes++;
				t.strategy.last =
					x.strategy ?? x.decision ?? "Revised remaining milestones";
			}
			t.plan = revised;
			delete t.strategy.reason;
			delete t.strategy.deferred;
			// Planning alone does not mutate the workspace. New work still gates completion.
			if (t.status !== "IN_PROGRESS") transition(t, "IN_PROGRESS");
			savePoint(t, "Plan updated");
		}
	}
	if (x.decision) t.decisions.push(x.decision);
	if (x.discovery) t.discoveries.push(x.discovery);
	t.decisions = t.decisions.slice(-32);
	t.discoveries = t.discoveries.slice(-32);
	if (x.cognitive) {
		if (!t.cognitive) {
			t.cognitive = {
				version: 1,
				phase: "understanding",
				thinkingMode: "auto",
				interpretation: t.objective,
				complexity: {
					level: "moderate",
					reason: "Initialized on cognitive update",
					manuallyOverridden: false,
				},
				assumptions: [],
				hypotheses: [],
				decisions: [],
				openQuestions: [],
				risks: [],
				critiques: [],
				nextAction: "Continue investigation or implementation",
				lastUpdated: new Date().toISOString(),
			};
		}
		applyCognitiveUpdate(t.cognitive, x.cognitive, maxHypotheses);
	}
	if (x.done !== undefined) {
		const s = t.plan[x.done];
		if (
			!s ||
			t.recovery.pending.length ||
			s.done ||
			s.depends.some((i) => !t.plan[i]?.done) ||
			t.recovery.uncertain
		)
			throw Error("Invalid or blocked milestone");
		s.done = true;
		delete t.strategy.reason;
		delete t.strategy.deferred;
		t.progress++;
		savePoint(t, "Milestone checked");
	}
	if (x.wait || x.blocked)
		rest(t, x.wait ?? x.blocked ?? "Waiting", x.condition, !!x.blocked);
	if (x.criterion !== undefined) {
		if (!x.summary || !x.proof)
			throw Error("Provide observed proof and concise result");
		verify(t, x.criterion, x.summary, x.proof);
	}
}
export function ready(t: Task) {
	return t.plan
		.flatMap((step, i) =>
			!step.done && step.depends.every((d) => t.plan[d]?.done) ? [i] : [],
		)
		.sort(
			(a, b) =>
				Number(a === t.strategy.deferred) - Number(b === t.strategy.deferred),
		);
}
export function adapt(t: Task, reason: string) {
	if (t.strategy.reason || t.recovery.uncertain || !running(t)) return;
	const candidates = ready(t);
	t.strategy.reason = reason;
	if (candidates.length > 1) t.strategy.deferred = candidates[0];
	savePoint(t, "Strategy review requested");
}
export function evaluate(t: Task, settings: Options, now = Date.now()) {
	if (!running(t)) return false;
	const defaults = modes[t.mode];
	t.phase = "evaluate";
	t.stalls = t.progress > t.observed ? 0 : t.stalls + 1;
	t.observed = t.progress;
	const stop =
		budgetStop(t.usage, settings) ??
		(t.recovery.pending.length
			? "Unconfirmed tool outcome"
			: t.failures >= settings.maxFailures
				? "Repeated failures"
				: t.round >= (settings.maxCycles ?? defaults.cycles)
					? "Continuation limit"
					: settings.budgetMinutes &&
							now - t.since >= settings.budgetMinutes * 60000
						? "Time budget exhausted"
						: t.stalls >= (settings.maxStalls ?? defaults.stalls)
							? "No verified progress"
							: null);
	if (t.stalls && !stop)
		adapt(
			t,
			"No milestone or criterion advanced. Split the next step or change approach.",
		);
	if (stop) {
		rest(t, stop, undefined, true);
		return false;
	}
	t.cycles++;
	t.round++;
	t.phase = "checkpoint";
	savePoint(t, "Continuation reserved");
	t.phase = t.status === "VERIFYING" ? "evaluate" : "act";
	return true;
}
