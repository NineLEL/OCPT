import type { ProjectMemory } from "./brain.js";
import {
	activeStages,
	critiqueChecklist,
	effectiveDepth,
	hypothesisSummary,
} from "./cognitive.js";
import type { Options } from "./config.js";
import {
	detectConflicts,
	selectSpecialists,
	type SpecialistRole,
} from "./delegation.js";
import type { DiagnosticFinding } from "./diagnostics.js";
import { digest } from "./safety.js";
import type { Task } from "./state.js";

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
		stages: string[];
		interpretation?: string;
		hypotheses: Array<{
			id: string;
			claim: string;
			confidence: number;
			status: string;
			evidenceCount: number;
		}>;
		hypothesisCounts: ReturnType<typeof hypothesisSummary>;
		decisions: Array<{ id: string; choice: string; rationale: string }>;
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
		staleWarning?: boolean;
	}>;
	delegation?: {
		recommended: SpecialistRole[];
		nativeTool: string | null;
		active: Array<{
			id: string;
			role: string;
			status: string;
			objective: string;
		}>;
		conflicts: Array<{ roles: string[]; reason: string }>;
	};
	diagnostics: Array<{
		kind: string;
		severity: string;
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

	const cognitivePacket = cog
		? {
				phase: cog.phase,
				thinkingMode: cog.thinkingMode,
				complexity: {
					level: cog.complexity.level,
					reason: cog.complexity.reason,
				},
				effectiveDepth: depth,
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
				})),
				hypothesisCounts: hypothesisSummary(cog),
				decisions: cog.decisions.slice(-4).map((d) => ({
					id: d.id,
					choice: d.choice.slice(0, 140),
					rationale: d.rationale.slice(0, 160),
				})),
				openQuestions: cog.openQuestions.slice(-4),
				risks: cog.risks.slice(-4),
				critiqueChecklist: showCritique
					? critiqueChecklist(level, depth)
					: undefined,
				nextAction: cog.nextAction,
			}
		: undefined;

	const projectMemory = memories.slice(0, 5).map((m) => ({
		id: m.id,
		category: m.category,
		title: m.title.slice(0, 100),
		content: m.content.slice(0, 220),
		status: m.status,
		staleWarning: m.status === "stale" ? true : undefined,
	}));

	const recommended = selectSpecialists({
		objective: task.objective,
		description: task.description,
		complexity: level,
		mode: depth,
		config: settings.delegation,
	});
	const conflicts = detectConflicts(task.delegations);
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
					})),
					conflicts: conflicts.map((c) => ({
						roles: c.roles,
						reason: c.reason,
					})),
				}
			: undefined;

	const diagPacket = diagnostics.slice(0, 4).map((d) => ({
		kind: d.kind,
		severity: d.severity,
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
