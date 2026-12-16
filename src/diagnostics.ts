import type { ProjectBrain } from "./brain.js";
import type { Options } from "./config.js";
import { detectConflicts } from "./delegation.js";
import type { Metrics } from "./observe.js";
import type { Task } from "./state.js";

export interface DiagnosticFinding {
	kind:
		| "repeated_search"
		| "repeated_read"
		| "investigation_loop"
		| "repeated_failure"
		| "hypothesis_stale"
		| "delegation_conflict"
		| "excessive_delegation"
		| "verification_gap";
	severity: "info" | "warning";
	message: string;
	recommendation: string;
}

export interface DiagnosticContext {
	hasCodeGraph?: boolean;
	hasInspect?: boolean;
}

/**
 * Evaluate runtime metrics, task state, hypotheses, and delegations
 * to detect unproductive behavior and suggest targeted strategy adaptations.
 */
export function diagnose(
	task: Task,
	metrics: Metrics,
	settings: Options,
	ctx: DiagnosticContext = {},
): DiagnosticFinding[] {
	const findings: DiagnosticFinding[] = [];

	if (metrics.repeatedSearches >= 2) {
		findings.push({
			kind: "repeated_search",
			severity: "warning",
			message: `${metrics.repeatedSearches} repeated searches detected.`,
			recommendation: ctx.hasCodeGraph
				? "Switch from broad text searches to CodeGraph symbol/dependency tracing."
				: ctx.hasInspect
					? "Narrow search using targeted file inspection/outlines."
					: "Reuse earlier search findings or narrow the target path.",
		});
	}

	if (metrics.repeatedReads >= 2) {
		findings.push({
			kind: "repeated_read",
			severity: "warning",
			message: `${metrics.repeatedReads} repeated file reads without new progress.`,
			recommendation:
				"Record key discoveries in cognitive state instead of reopening identical files.",
		});
	}

	if (metrics.loops >= 1) {
		findings.push({
			kind: "investigation_loop",
			severity: "warning",
			message: `${metrics.loops} tool loop(s) detected.`,
			recommendation:
				"Change investigation strategy, narrow scope, or transition to deciding/executing.",
		});
	}

	if (task.failures >= 1 || task.strategy.changes >= 2) {
		findings.push({
			kind: "repeated_failure",
			severity: "warning",
			message: `Task has ${task.failures} active failure(s) and ${task.strategy.changes} strategy change(s).`,
			recommendation:
				"Re-evaluate current assumptions/hypotheses and isolate the root cause before retrying.",
		});
	}

	if (task.cognitive) {
		const rejected = task.cognitive.hypotheses.filter(
			(h) => h.status === "rejected",
		).length;
		const active = task.cognitive.hypotheses.filter(
			(h) => h.status === "proposed" || h.status === "investigating",
		);
		if (rejected > 0 && active.length > 0) {
			findings.push({
				kind: "hypothesis_stale",
				severity: "info",
				message: `${rejected} hypothesis(es) rejected; ${active.length} candidate(s) remain.`,
				recommendation: `Test the next highest-confidence candidate: ${active.toSorted((a, b) => b.confidence - a.confidence)[0]?.id}.`,
			});
		}
	}

	const conflicts = detectConflicts(task.delegations);
	if (conflicts.length > 0) {
		findings.push({
			kind: "delegation_conflict",
			severity: "warning",
			message: `${conflicts.length} conflicting specialist conclusion(s) detected.`,
			recommendation:
				"Reconcile conflicting worker evidence before implementing changes.",
		});
	}

	if (
		task.delegations.length >=
		Math.max(1, settings.delegation.maxWorkersPerObjective - 1)
	) {
		findings.push({
			kind: "excessive_delegation",
			severity: "info",
			message: `Delegation budget nearly full (${task.delegations.length}/${settings.delegation.maxWorkersPerObjective}).`,
			recommendation:
				"Synthesize existing specialist findings rather than spawning additional workers.",
		});
	}

	const allStepsDone =
		task.plan.length > 0 && task.plan.every((step) => step.done);
	const remainingCriteria = task.criteria.length - task.evidence.length;
	if (allStepsDone && remainingCriteria > 0) {
		findings.push({
			kind: "verification_gap",
			severity: "info",
			message: `All milestones done, but ${remainingCriteria} criterion(a) still lack verified evidence.`,
			recommendation:
				"Run the targeted regression/verification check and submit observed proof before finishing.",
		});
	}

	return findings;
}

export interface ConsolidationSummary {
	saved: number;
	merged: number;
	skipped: number;
}

/**
 * Consolidate durable, supported knowledge from a completed task into Project Brain.
 * Never promotes unverified speculation to verified memory; never modifies source code.
 */
export async function consolidateExperience(
	task: Task,
	brain: ProjectBrain,
): Promise<ConsolidationSummary> {
	const summary: ConsolidationSummary = { saved: 0, merged: 0, skipped: 0 };
	const now = new Date().toISOString();
	const verifiedEvidence = task.evidence
		.filter((e) => e.receipt !== null)
		.map((e) => ({
			type: "test" as const,
			reference: `${e.receipt?.tool}:${e.receipt?.check ?? "check"} (${e.summary.slice(0, 80)})`,
			observedAt: now,
		}));

	// 1. Consolidate structured cognitive decisions
	for (const d of task.cognitive?.decisions ?? []) {
		try {
			const res = await brain.add({
				category: "decision",
				title: d.choice.slice(0, 120),
				content:
					`${d.rationale}${d.consequences.length ? ` Consequences: ${d.consequences.join("; ")}` : ""}`.slice(
						0,
						600,
					),
				tags: ["task-decision"],
				evidence: verifiedEvidence.slice(0, 3),
				confidence: verifiedEvidence.length ? 0.85 : 0.6,
				status: verifiedEvidence.length ? "verified" : "provisional",
			});
			if (res.merged) summary.merged++;
			else summary.saved++;
		} catch {
			summary.skipped++;
		}
	}

	// 2. Consolidate rejected hypotheses as lessons so future tasks avoid repeating failed paths
	for (const h of task.cognitive?.hypotheses ?? []) {
		if (h.status !== "rejected" || h.evidence.length === 0) continue;
		try {
			const res = await brain.add({
				category: "lesson",
				title: `Rejected: ${h.claim}`.slice(0, 120),
				content:
					`Hypothesis rejected with evidence: ${h.evidence.join("; ")}`.slice(
						0,
						600,
					),
				tags: ["rejected-hypothesis"],
				evidence: h.evidence.slice(0, 3).map((ref) => ({
					type: "tool" as const,
					reference: ref,
					observedAt: now,
				})),
				confidence: 0.75,
				status: "verified",
			});
			if (res.merged) summary.merged++;
			else summary.saved++;
		} catch {
			summary.skipped++;
		}
	}

	// 3. Consolidate confirmed hypotheses with evidence as architecture/known_issue facts
	for (const h of task.cognitive?.hypotheses ?? []) {
		if (h.status !== "confirmed" || h.evidence.length === 0) continue;
		try {
			const res = await brain.add({
				category: "known_issue",
				title: h.claim.slice(0, 120),
				content: `Confirmed finding: ${h.evidence.join("; ")}`.slice(0, 600),
				tags: ["confirmed-hypothesis"],
				evidence: h.evidence.slice(0, 3).map((ref) => ({
					type: "tool" as const,
					reference: ref,
					observedAt: now,
				})),
				confidence: Math.max(0.8, h.confidence),
				status: "verified",
			});
			if (res.merged) summary.merged++;
			else summary.saved++;
		} catch {
			summary.skipped++;
		}
	}

	return summary;
}
