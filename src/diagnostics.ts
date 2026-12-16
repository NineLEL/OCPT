import type { MemoryEvidence, ProjectBrain, ProjectMemory } from "./brain.js";
import type { Options } from "./config.js";
import { detectConflicts } from "./delegation.js";
import type { Metrics } from "./observe.js";
import { digest } from "./safety.js";
import type { Task } from "./state.js";

export interface DiagnosticFinding {
	kind:
		| "repeated_search"
		| "repeated_read"
		| "investigation_loop"
		| "repeated_failure"
		| "stalled_milestone"
		| "hypothesis_stale"
		| "contradictory_decision"
		| "stale_memory"
		| "delegation_conflict"
		| "excessive_delegation"
		| "repeated_replan"
		| "verification_gap"
		| "missing_criteria";
	severity: "info" | "warning";
	message: string;
	why: string;
	evidence: string;
	recommendation: string;
}

export interface DiagnosticContext {
	hasCodeGraph?: boolean;
	hasInspect?: boolean;
	memories?: ProjectMemory[];
}

const FILE_REF_RE =
	/\b(?:src|test|docs|scripts|packages|lib|app|server|client)\/[\w./-]+\.[a-z0-9]{1,8}\b/gi;

function extractFileRefs(text: string): string[] {
	const matches = text.match(FILE_REF_RE) ?? [];
	return [...new Set(matches.map((m) => m.replace(/:\d+$/, "")))];
}

function lexicalOverlap(a: string, b: string): number {
	const tok = (s: string) =>
		new Set(
			s
				.toLowerCase()
				.replace(/[^a-z0-9_./-]+/g, " ")
				.split(/\s+/)
				.filter((w) => w.length >= 4),
		);
	const sa = tok(a);
	const sb = tok(b);
	let hits = 0;
	for (const x of sa) if (sb.has(x)) hits++;
	return hits;
}

/**
 * Evaluate runtime metrics, task state, hypotheses, memories, and delegations
 * to detect unproductive behavior and guide targeted self-correction.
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
			why: "Repeating identical searches burns context without producing new evidence.",
			evidence: `repeatedSearches=${metrics.repeatedSearches}`,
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
			why: "Reopening identical files indicates discoveries are not being persisted in working memory.",
			evidence: `repeatedReads=${metrics.repeatedReads}`,
			recommendation:
				"Record key discoveries in cognitive state instead of reopening identical files.",
		});
	}

	if (metrics.loops >= 1) {
		findings.push({
			kind: "investigation_loop",
			severity: "warning",
			message: `${metrics.loops} tool loop(s) detected.`,
			why: "Three identical consecutive tool calls indicate a stalled exploration loop.",
			evidence: `loops=${metrics.loops}, streak=${metrics.streak}`,
			recommendation:
				"Change investigation strategy, narrow scope, or transition to deciding/executing.",
		});
	}

	if (task.failures >= 1 || task.strategy.changes >= 2) {
		findings.push({
			kind: "repeated_failure",
			severity: "warning",
			message: `Task has ${task.failures} active failure(s) and ${task.strategy.changes} strategy change(s).`,
			why: "Retrying the same failing assumption wastes cycles and risks compounding errors.",
			evidence: `failures=${task.failures}, strategyChanges=${task.strategy.changes}`,
			recommendation:
				"Re-evaluate current assumptions/hypotheses and isolate the root cause before retrying.",
		});
	}

	if (task.stalls >= 1) {
		findings.push({
			kind: "stalled_milestone",
			severity: "warning",
			message: `No milestone or verification progress for ${task.stalls} cycle(s).`,
			why: "Current milestone may be too broad or blocked by an unrecorded dependency.",
			evidence: `stalls=${task.stalls}, progress=${task.progress}`,
			recommendation:
				"Split the active milestone into a concrete diagnostic step or surface the concrete blocker.",
		});
	}

	if (task.strategy.changes >= 3) {
		findings.push({
			kind: "repeated_replan",
			severity: "warning",
			message: `Plan has been revised ${task.strategy.changes} times.`,
			why: "Frequent replanning without completing steps indicates missing upstream investigation.",
			evidence: `strategyChanges=${task.strategy.changes}`,
			recommendation:
				"Pause replanning, verify the blocking assumption with direct evidence, and lock the next small milestone.",
		});
	}

	if (task.cognitive) {
		const rejected = task.cognitive.hypotheses.filter(
			(h) => h.status === "rejected",
		);
		const active = task.cognitive.hypotheses.filter(
			(h) =>
				h.status === "proposed" ||
				h.status === "investigating" ||
				h.status === "challenged",
		);
		if (rejected.length > 0 && active.length > 0) {
			const top = active.toSorted((a, b) => b.confidence - a.confidence)[0];
			findings.push({
				kind: "hypothesis_stale",
				severity: "info",
				message: `${rejected.length} hypothesis(es) rejected; ${active.length} candidate(s) remain.`,
				why: "Avoid revisiting disproven approaches while stronger candidates remain untested.",
				evidence: `rejected=${rejected.map((h) => h.id).join(",")}`,
				recommendation: `Test the next highest-confidence candidate: ${top?.id} (${top?.claim.slice(0, 80)}).`,
			});
		}

		// Detect contradictory active decisions
		const activeDecisions = task.cognitive.decisions.filter(
			(d) => (d.status ?? "active") === "active",
		);
		const neg =
			/\b(not|no|never|avoid|remove|replace|instead of|disable|reject)\b/i;
		for (let i = 0; i < activeDecisions.length; i++) {
			for (let j = i + 1; j < activeDecisions.length; j++) {
				const a = activeDecisions[i];
				const b = activeDecisions[j];
				if (!a || !b) continue;
				if (
					lexicalOverlap(a.choice, b.choice) >= 2 &&
					neg.test(a.choice) !== neg.test(b.choice)
				) {
					findings.push({
						kind: "contradictory_decision",
						severity: "warning",
						message: `Active decisions ${a.id} and ${b.id} appear contradictory.`,
						why: "Conflicting active decisions cause inconsistent edits and verification failures.",
						evidence: `${a.id}: "${a.choice.slice(0, 50)}" vs ${b.id}: "${b.choice.slice(0, 50)}"`,
						recommendation: `Supersede the outdated decision explicitly with decision.supersedes before editing further.`,
					});
					break;
				}
			}
		}
	}

	// Check retrieved Project Brain memories for staleness or disputes
	const staleOrDisputed = (ctx.memories ?? []).filter(
		(m) => m.status === "stale" || m.status === "disputed",
	);
	if (staleOrDisputed.length > 0) {
		findings.push({
			kind: "stale_memory",
			severity: "warning",
			message: `${staleOrDisputed.length} retrieved Project Brain memory entry(ies) are stale or disputed.`,
			why: "Acting on outdated or contradictory memory can lead to wrong assumptions.",
			evidence: staleOrDisputed
				.slice(0, 3)
				.map((m) => `${m.id}(${m.status})`)
				.join(", "),
			recommendation:
				"Re-verify affected files directly before relying on stale or disputed memories.",
		});
	}

	const conflicts = detectConflicts(task.delegations).filter(
		(c) => !c.resolved,
	);
	if (conflicts.length > 0) {
		findings.push({
			kind: "delegation_conflict",
			severity: "warning",
			message: `${conflicts.length} unresolved specialist conflict(s) detected.`,
			why: "Unreconciled disagreements between specialists risk introducing regressions or missed requirements.",
			evidence: conflicts
				.slice(0, 2)
				.map((c) => `${c.roles.join(" vs ")}: ${c.reason}`)
				.join("; "),
			recommendation:
				"Inspect both specialists' evidence and reconcile the conflict via delegate op=resolve before implementing or completing.",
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
			why: "Spawning more workers adds coordination overhead without improving clarity.",
			evidence: `delegations=${task.delegations.length}/${settings.delegation.maxWorkersPerObjective}`,
			recommendation:
				"Synthesize existing specialist findings rather than spawning additional workers.",
		});
	}

	if (
		task.criteria.length === 1 &&
		task.criteria[0] === task.objective &&
		task.plan.length >= 3
	) {
		findings.push({
			kind: "missing_criteria",
			severity: "info",
			message:
				"Multi-step task has only a single generic acceptance criterion.",
			why: "Concrete verification checks reduce false completion confidence.",
			evidence: `steps=${task.plan.length}, criteria=1`,
			recommendation:
				"Ensure verification explicitly proves each critical requirement before marking complete.",
		});
	}

	const allStepsDone =
		task.plan.length > 0 && task.plan.every((step) => step.done);
	const freshEvidenceCount = task.evidence.filter(
		(e) => (e.status ?? "verified") === "verified",
	).length;
	const remainingCriteria = task.criteria.length - freshEvidenceCount;
	if (allStepsDone && remainingCriteria > 0) {
		const staleCount = task.evidence.filter((e) => e.status === "stale").length;
		findings.push({
			kind: "verification_gap",
			severity: staleCount > 0 ? "warning" : "info",
			message:
				staleCount > 0
					? `${staleCount} verified criterion(a) became stale after edits; ${remainingCriteria} criterion(a) need fresh proof.`
					: `All milestones done, but ${remainingCriteria} criterion(a) still lack verified evidence.`,
			why: "OCPT completion requires fresh observed evidence for every acceptance criterion.",
			evidence: `verified=${freshEvidenceCount}/${task.criteria.length}, stale=${staleCount}`,
			recommendation:
				"Run the targeted regression/verification check and submit observed proof before finishing.",
		});
	}

	return findings;
}

export interface ConsolidationSummary {
	saved: number;
	merged: number;
	unchanged: number;
	skipped: number;
}

function buildEvidenceFromText(
	ref: string,
	now: string,
	provenance: MemoryEvidence["provenance"] = "tool",
): MemoryEvidence {
	const fileMatch = ref.match(FILE_REF_RE)?.[0];
	if (fileMatch) {
		return {
			type: "file",
			reference: fileMatch,
			summary: ref.slice(0, 180),
			provenance: "file",
			observedAt: now,
		};
	}
	return {
		type: "tool",
		reference: ref.slice(0, 240),
		provenance,
		observedAt: now,
	};
}

/**
 * Consolidate durable, supported knowledge from a completed task into Project Brain.
 * - Associates evidence ONLY with the specific decision/hypothesis it actually supports.
 * - Keeps rejected hypotheses explicitly labeled with outcome="rejected".
 * - Fully idempotent via stable consolidationKey per task artifact.
 * - Never promotes speculative conclusions without supporting evidence.
 */
export async function consolidateExperience(
	task: Task,
	brain: ProjectBrain,
	opts: { workspaceDir?: string } = {},
): Promise<ConsolidationSummary> {
	const summary: ConsolidationSummary = {
		saved: 0,
		merged: 0,
		unchanged: 0,
		skipped: 0,
	};
	const now = new Date().toISOString();

	const freshReceiptEvidence = task.evidence.filter(
		(e) => e.receipt !== null && (e.status ?? "verified") === "verified",
	);

	const receiptToMemoryEvidence = (
		e: Task["evidence"][number],
	): MemoryEvidence => ({
		type: "test",
		reference: `${e.receipt?.tool}:${e.receipt?.check ?? "check"} (${e.summary.slice(0, 80)})`,
		summary: e.summary.slice(0, 180),
		provenance: "test",
		observedAt: now,
	});

	const recordResult = (res: { merged: boolean; unchanged?: boolean }) => {
		if (res.unchanged) summary.unchanged++;
		else if (res.merged) summary.merged++;
		else summary.saved++;
	};

	// 1. Consolidate active structured cognitive decisions with claim-matched evidence ONLY
	const activeDecisions = (task.cognitive?.decisions ?? []).filter(
		(d) => (d.status ?? "active") === "active",
	);
	const soleObjectiveMatch =
		task.criteria.length === 1 &&
		activeDecisions.length === 1 &&
		freshReceiptEvidence.length === 1;

	for (const d of activeDecisions) {
		try {
			const matchedEvidence: MemoryEvidence[] = [];
			const decisionText = `${d.choice} ${d.rationale} ${d.consequences.join(" ")}`;
			const files = extractFileRefs(
				`${decisionText} ${(d.evidence ?? []).join(" ")}`,
			);

			// Direct explicit evidence attached to the decision
			for (const ref of d.evidence ?? []) {
				matchedEvidence.push(buildEvidenceFromText(ref, now));
			}

			// Explicit criteria linkage on the decision
			const explicitCriteria = new Set(d.criteria ?? []);
			for (const ev of freshReceiptEvidence) {
				const criterionText = task.criteria[ev.criterion] ?? "";
				const explicitHit = explicitCriteria.has(ev.criterion);
				const lexicalHit =
					explicitCriteria.size === 0 &&
					(lexicalOverlap(decisionText, `${criterionText} ${ev.summary}`) >=
						2 ||
						(ev.scope?.length &&
							files.some((f) =>
								ev.scope?.some((s) => f.includes(s) || s.includes(f)),
							)));
				if (explicitHit || lexicalHit || soleObjectiveMatch) {
					matchedEvidence.push(receiptToMemoryEvidence(ev));
				}
			}

			const hasSupport = matchedEvidence.length > 0;
			const res = await brain.add(
				{
					category: "decision",
					title: d.choice.slice(0, 120),
					content:
						`${d.rationale}${d.consequences.length ? ` Consequences: ${d.consequences.join("; ")}` : ""}`.slice(
							0,
							600,
						),
					tags: ["task-decision"],
					evidence: matchedEvidence.slice(0, 4),
					files: files.slice(0, 8),
					confidence: hasSupport ? Math.max(0.8, d.confidence ?? 0.8) : 0.55,
					status: hasSupport ? "verified" : "provisional",
					outcome: "fact",
					sourceTaskId: task.id,
					consolidationKey: `task:${task.id}:decision:${d.id}`,
				},
				opts,
			);
			recordResult(res);
		} catch {
			summary.skipped++;
		}
	}

	// 2. Consolidate rejected hypotheses as explicitly-labeled rejected approaches
	for (const h of task.cognitive?.hypotheses ?? []) {
		const contra = [...(h.contradictingEvidence ?? []), ...h.evidence].filter(
			Boolean,
		);
		if (h.status !== "rejected" || contra.length === 0) continue;
		try {
			const files = extractFileRefs(`${h.claim} ${contra.join(" ")}`);
			const reason =
				h.rejectionReason ?? contra[0] ?? "Contradicted by evidence";
			const res = await brain.add(
				{
					category: "lesson",
					title: `Rejected: ${h.claim}`.slice(0, 120),
					content:
						`Rejected hypothesis. Reason: ${reason}. Evidence: ${contra.slice(0, 3).join("; ")}`.slice(
							0,
							600,
						),
					tags: ["rejected-hypothesis", "avoid-repeat"],
					evidence: contra
						.slice(0, 3)
						.map((ref) => buildEvidenceFromText(ref, now)),
					files: files.slice(0, 8),
					confidence: 0.8,
					status: "verified",
					outcome: "rejected",
					sourceTaskId: task.id,
					consolidationKey: `task:${task.id}:hyp-rej:${h.id}`,
				},
				opts,
			);
			recordResult(res);
		} catch {
			summary.skipped++;
		}
	}

	// 3. Consolidate confirmed hypotheses with concrete evidence
	for (const h of task.cognitive?.hypotheses ?? []) {
		if (h.status !== "confirmed" || h.evidence.length === 0) continue;
		try {
			const files = extractFileRefs(`${h.claim} ${h.evidence.join(" ")}`);
			const res = await brain.add(
				{
					category: "known_issue",
					title: h.claim.slice(0, 120),
					content: `Confirmed finding: ${h.evidence.join("; ")}`.slice(0, 600),
					tags: ["confirmed-hypothesis"],
					evidence: h.evidence
						.slice(0, 3)
						.map((ref) => buildEvidenceFromText(ref, now)),
					files: files.slice(0, 8),
					confidence: Math.max(0.8, h.confidence),
					status: "verified",
					outcome: "fact",
					sourceTaskId: task.id,
					consolidationKey: `task:${task.id}:hyp-conf:${h.id}`,
				},
				opts,
			);
			recordResult(res);
		} catch {
			summary.skipped++;
		}
	}

	// 4. Consolidate explicit project constraints provided by the user
	for (let i = 0; i < task.constraints.length; i++) {
		const constraint = task.constraints[i];
		if (!constraint || constraint.length < 12) continue;
		try {
			const files = extractFileRefs(constraint);
			const res = await brain.add(
				{
					category: "constraint",
					title: constraint.slice(0, 120),
					content:
						`Project constraint from objective "${task.objective.slice(0, 100)}": ${constraint}`.slice(
							0,
							600,
						),
					tags: ["task-constraint"],
					evidence: [
						{
							type: "user",
							reference: `Objective: ${task.objective.slice(0, 120)}`,
							provenance: "user",
							observedAt: now,
						},
					],
					files: files.slice(0, 8),
					confidence: 0.85,
					status: "verified",
					outcome: "fact",
					sourceTaskId: task.id,
					consolidationKey: `task:${task.id}:constraint:${digest(constraint).slice(0, 10)}`,
				},
				opts,
			);
			recordResult(res);
		} catch {
			summary.skipped++;
		}
	}

	// 5. Consolidate durable discoveries (those referencing concrete files/APIs) as provisional unless file-backed
	for (const disc of task.discoveries.slice(-8)) {
		const files = extractFileRefs(disc);
		const looksDurable =
			files.length > 0 ||
			/\b(?:api|schema|contract|invariant|protocol|architecture|constraint|incompatible|requires)\b/i.test(
				disc,
			);
		if (!looksDurable || disc.length < 18) continue;
		try {
			const res = await brain.add(
				{
					category: "architecture",
					title: disc.slice(0, 120),
					content: disc.slice(0, 600),
					tags: ["discovery"],
					evidence: files.slice(0, 2).map((f) => ({
						type: "file" as const,
						reference: f,
						provenance: "file" as const,
						observedAt: now,
					})),
					files: files.slice(0, 8),
					confidence: files.length ? 0.7 : 0.55,
					status: "provisional",
					outcome: "lesson",
					sourceTaskId: task.id,
					consolidationKey: `task:${task.id}:discovery:${digest(disc).slice(0, 10)}`,
				},
				opts,
			);
			recordResult(res);
		} catch {
			summary.skipped++;
		}
	}

	return summary;
}
