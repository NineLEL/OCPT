import type { ProjectMemory } from "./brain.js";
import {
	activeStages,
	critiqueChecklist,
	deriveNextAction,
	effectiveDepth,
	executionDimensions,
	hypothesisSummary,
} from "./cognitive.js";
import type { Options } from "./config.js";
import {
	detectConflicts,
	selectSpecialists,
	synthesizeDelegations,
	type SpecialistRole,
} from "./delegation.js";
import type { DiagnosticFinding } from "./diagnostics.js";
import { digest } from "./safety.js";
import { ready, type Task } from "./state.js";

export interface CapabilitySummary {
	codegraph: boolean;
	aft: {
		search: boolean;
		inspect: boolean;
		safety: boolean;
		background: boolean;
	};
	magicContext: {
		search: boolean;
		expand: boolean;
		memory: boolean;
		note: boolean;
	};
	plannotator: boolean;
	nativeDelegation: string | null;
}

export interface ContextPacket {
	cognitive?: {
		phase: string;
		thinkingMode: string;
		complexity: { level: string; reason: string };
		effectiveDepth: Options["mode"];
		dimensions: ReturnType<typeof executionDimensions>;
		stages: string[];
		interpretation?: string;
		hypotheses: Array<{
			id: string;
			claim: string;
			confidence: number;
			status: string;
			evidenceCount: number;
			contradictingCount?: number;
			rejectionReason?: string;
		}>;
		hypothesisCounts: ReturnType<typeof hypothesisSummary>;
		decisions: Array<{
			id: string;
			choice: string;
			rationale: string;
			status: string;
		}>;
		rejectedApproaches?: string[];
		openQuestions: string[];
		risks: string[];
		critiqueChecklist?: string[];
		nextAction: string;
	};
	projectMemory: Array<{
		id: string;
		category: string;
		title: string;
		content: string;
		status: string;
		outcome?: string;
		confidence: number;
		evidenceSummary?: string;
		staleWarning?: boolean;
		disputedWarning?: boolean;
		contradicts?: string[];
	}>;
	delegation?: {
		recommended: SpecialistRole[];
		nativeTool: string | null;
		active: Array<{
			id: string;
			role: string;
			status: string;
			objective: string;
			evidenceQuality?: string;
		}>;
		synthesis?: ReturnType<typeof synthesizeDelegations>;
		conflicts: Array<{
			roles: string[];
			reason: string;
			severity: string;
			resolved: boolean;
		}>;
	};
	diagnostics: Array<{
		kind: string;
		severity: string;
		what: string;
		why: string;
		recommendation: string;
	}>;
	fingerprint: string;
}

/**
 * Construct a compact, selective, bounded context packet for the current task.
 * Never dumps raw conversations, full files, or unchanged bulk memory.
 */
export function buildContextPacket(
	task: Task,
	settings: Options,
	memories: ProjectMemory[],
	capabilities: CapabilitySummary,
	diagnostics: DiagnosticFinding[],
): ContextPacket {
	const cog = task.cognitive;
	const level = cog?.complexity.level ?? "moderate";
	const depth = effectiveDepth(level, task.mode, settings.thinking);
	const dimensions = executionDimensions(level, task.mode, settings.thinking);
	const stages = activeStages(
		level,
		depth,
		cog?.thinkingMode ?? settings.thinking.mode,
		settings.thinking.selfCritique,
	);

	const showCritique =
		!!cog &&
		settings.thinking.selfCritique &&
		(cog.phase === "challenging" ||
			level === "complex" ||
			level === "critical" ||
			depth === "maximum");

	const conflicts = detectConflicts(task.delegations);
	const unresolvedConflict = conflicts.find((c) => !c.resolved);
	const nextReadyIdx = ready(task)[0];
	const nextMilestone =
		nextReadyIdx !== undefined ? task.plan[nextReadyIdx]?.label : undefined;
	const staleEv = task.evidence.find((e) => e.status === "stale");
	const unverifiedIdx = task.criteria.findIndex(
		(_, i) =>
			!task.evidence.some(
				(e) => e.criterion === i && (e.status ?? "verified") === "verified",
			),
	);

	const resolvedNextAction = deriveNextAction({
		objective: task.objective,
		cognitive: cog,
		nextMilestone,
		staleCriterion:
			staleEv !== undefined ? task.criteria[staleEv.criterion] : undefined,
		unverifiedCriterion:
			unverifiedIdx >= 0 ? task.criteria[unverifiedIdx] : undefined,
		conflictReason: unresolvedConflict?.reason,
		blocker: task.blockers[0],
	});

	// Gather rejected approaches from working memory and Project Brain so agent avoids repeats
	const rejectedApproaches = [
		...(cog?.hypotheses ?? [])
			.filter((h) => h.status === "rejected")
			.map(
				(h) =>
					`${h.id} (rejected): ${h.claim.slice(0, 100)}${h.rejectionReason ? ` — ${h.rejectionReason.slice(0, 80)}` : ""}`,
			),
		...memories
			.filter((m) => m.outcome === "rejected")
			.map(
				(m) => `Brain ${m.id} (rejected approach): ${m.title.slice(0, 100)}`,
			),
	].slice(0, 5);

	const cognitivePacket = cog
		? {
				phase: cog.phase,
				thinkingMode: cog.thinkingMode,
				complexity: {
					level: cog.complexity.level,
					reason: cog.complexity.reason,
				},
				effectiveDepth: depth,
				dimensions,
				stages,
				interpretation:
					cog.interpretation === task.objective
						? undefined
						: cog.interpretation,
				hypotheses: cog.hypotheses.slice(-5).map((h) => ({
					id: h.id,
					claim: h.claim.slice(0, 160),
					confidence: h.confidence,
					status: h.status,
					evidenceCount: h.evidence.length,
					contradictingCount: h.contradictingEvidence?.length || undefined,
					rejectionReason: h.rejectionReason?.slice(0, 120),
				})),
				hypothesisCounts: hypothesisSummary(cog),
				decisions: cog.decisions.slice(-4).map((d) => ({
					id: d.id,
					choice: d.choice.slice(0, 140),
					rationale: d.rationale.slice(0, 160),
					status: d.status ?? "active",
				})),
				rejectedApproaches: rejectedApproaches.length
					? rejectedApproaches
					: undefined,
				openQuestions: cog.openQuestions.slice(-4),
				risks: cog.risks.slice(-4),
				critiqueChecklist: showCritique
					? critiqueChecklist(level, depth)
					: undefined,
				nextAction: resolvedNextAction,
			}
		: undefined;

	// Prioritize constraints, verified decisions, and disputed warnings within strict 5-item cap
	const orderedMemories = memories
		.filter((m) => m.status !== "rejected")
		.toSorted((a, b) => {
			const rank = (m: ProjectMemory) => {
				let r = 0;
				if (m.category === "constraint" || m.category === "decision") r += 3;
				if (m.status === "verified") r += 3;
				else if (m.status === "disputed") r += 2;
				else if (m.status === "stale") r -= 1;
				return r + m.confidence;
			};
			return rank(b) - rank(a);
		})
		.slice(0, 5);

	const projectMemory = orderedMemories.map((m) => ({
		id: m.id,
		category: m.category,
		title: m.title.slice(0, 100),
		content: m.content.slice(0, 220),
		status: m.status,
		outcome: m.outcome,
		confidence: m.confidence,
		evidenceSummary: m.evidence.length
			? m.evidence
					.slice(0, 2)
					.map((e) => `${e.type}:${e.reference.slice(0, 48)}`)
					.join("; ")
			: undefined,
		staleWarning: m.status === "stale" ? true : undefined,
		disputedWarning: m.status === "disputed" ? true : undefined,
		contradicts: m.contradictsIds.length ? m.contradictsIds : undefined,
	}));

	const recommended = selectSpecialists({
		objective: task.objective,
		description: task.description,
		complexity: level,
		mode: depth,
		config: settings.delegation,
		hypotheses: cog?.hypotheses.map((h) => h.claim),
		risks: cog?.risks,
		openQuestions: cog?.openQuestions,
		diagnostics: diagnostics.map((d) => d.kind),
	});
	const synthesis =
		task.delegations.length > 0
			? synthesizeDelegations(task.delegations)
			: undefined;

	const delegationPacket =
		recommended.length > 0 || task.delegations.length > 0
			? {
					recommended,
					nativeTool: capabilities.nativeDelegation,
					active: task.delegations.slice(-6).map((d) => ({
						id: d.task.id,
						role: d.task.role,
						status: d.status,
						objective: d.task.objective.slice(0, 120),
						evidenceQuality: d.result?.evidenceQuality,
					})),
					synthesis,
					conflicts: conflicts.map((c) => ({
						roles: c.roles,
						reason: c.reason,
						severity: c.severity,
						resolved: c.resolved,
					})),
				}
			: undefined;

	const diagPacket = diagnostics.slice(0, 4).map((d) => ({
		kind: d.kind,
		severity: d.severity,
		what: d.message,
		why: d.why,
		recommendation: d.recommendation,
	}));

	const core = {
		cognitive: cognitivePacket,
		projectMemory,
		delegation: delegationPacket,
		diagnostics: diagPacket,
	};

	return {
		...core,
		fingerprint: digest(JSON.stringify(core)).slice(0, 16),
	};
}
