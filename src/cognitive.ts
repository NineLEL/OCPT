import { z } from "zod";
import { type Options, thinkingMode, type ThinkingMode } from "./config.js";
import { fact, facts } from "./safety.js";

export const cognitivePhase = z.enum([
	"understanding",
	"investigating",
	"hypothesizing",
	"deciding",
	"executing",
	"challenging",
	"verifying",
	"consolidating",
]);
export type CognitivePhase = z.infer<typeof cognitivePhase>;

export const complexityLevel = z.enum([
	"trivial",
	"simple",
	"moderate",
	"complex",
	"critical",
]);
export type ComplexityLevel = z.infer<typeof complexityLevel>;

export const assumptionStatus = z.enum(["unverified", "supported", "rejected"]);

export const hypothesisStatus = z.enum([
	"proposed",
	"investigating",
	"supported",
	"challenged",
	"confirmed",
	"rejected",
	"superseded",
]);
export type HypothesisStatus = z.infer<typeof hypothesisStatus>;

export const decisionStatus = z.enum(["active", "superseded", "needs_review"]);
export type DecisionStatus = z.infer<typeof decisionStatus>;

export const assumptionSchema = z.strictObject({
	id: z.string().regex(/^[\w-]{1,32}$/),
	description: fact,
	status: assumptionStatus,
});

export const hypothesisSchema = z.strictObject({
	id: z.string().regex(/^[\w-]{1,32}$/),
	claim: fact,
	confidence: z.number().min(0).max(1),
	evidence: z.array(fact).max(12),
	contradictingEvidence: z.array(fact).max(12).default([]),
	rejectionReason: fact.optional(),
	nextAction: fact.optional(),
	status: hypothesisStatus,
});
export type Hypothesis = z.infer<typeof hypothesisSchema>;

export const decisionSchema = z.strictObject({
	id: z.string().regex(/^[\w-]{1,32}$/),
	choice: fact,
	alternatives: z.array(fact).max(8),
	rationale: fact,
	consequences: z.array(fact).max(8),
	constraints: z.array(fact).max(8).default([]),
	evidence: z.array(fact).max(12).default([]),
	criteria: z.array(z.int().nonnegative()).max(12).default([]),
	confidence: z.number().min(0).max(1).default(0.75),
	status: decisionStatus.default("active"),
	supersededBy: z
		.string()
		.regex(/^[\w-]{1,32}$/)
		.optional(),
});
export type StructuredDecision = z.infer<typeof decisionSchema>;

export const cognitiveStateSchema = z.strictObject({
	version: z.literal(1),
	phase: cognitivePhase,
	thinkingMode,
	interpretation: fact,
	complexity: z.strictObject({
		level: complexityLevel,
		reason: fact,
		manuallyOverridden: z.boolean(),
	}),
	assumptions: z.array(assumptionSchema).max(16),
	hypotheses: z.array(hypothesisSchema).max(12),
	decisions: z.array(decisionSchema).max(16),
	openQuestions: facts,
	risks: facts,
	critiques: facts,
	nextAction: fact,
	lastUpdated: z.string().min(1).max(64),
});
export type CognitiveState = z.infer<typeof cognitiveStateSchema>;

export interface ComplexityInput {
	objective: string;
	description?: string;
	criteria: string[];
	constraints: string[];
	exclusions: string[];
	specSections?: number;
	failures?: number;
	stalls?: number;
	strategyChanges?: number;
	priority?: "low" | "normal" | "high";
}

const trivialPattern =
	/^(?:fix typo|rename |update comment|format |bump version|adjust label|fix spelling|remove unused)\b/i;
const criticalPattern =
	/\b(?:security|auth(?:entication|orization)?|credential|migration|data loss|encryption|permission boundary|zero[- ]downtime|production incident|race condition|deadlock|memory leak|corruption)\b/i;
const complexPattern =
	/\b(?:architect(?:ure|ural)?|refactor|redesign|subsystem|synchroniz(?:e|ation)|distributed|concurren(?:t|cy)|protocol|state machine|lifecycle|persistence|crash|intermittent|flaky|regression|performance|bottleneck|cross[- ]module|multi[- ]file)\b/i;
const moderatePattern =
	/\b(?:investigate|debug|diagnose|integrate|extend|add support|upgrade|implement|optimize|test coverage|compatibility)\b/i;

/**
 * Deterministic, zero-model-call task complexity classifier.
 * Never relies on objective text length alone.
 */
export function classifyComplexity(
	input: ComplexityInput,
): CognitiveState["complexity"] {
	const text = `${input.objective} ${input.description ?? ""}`.trim();
	const reasons: string[] = [];
	let score = 0;

	if (
		trivialPattern.test(input.objective.trim()) &&
		input.criteria.length <= 1 &&
		input.constraints.length === 0 &&
		(input.specSections ?? 0) === 0 &&
		(input.failures ?? 0) === 0
	) {
		return {
			level: "trivial",
			reason: "Direct, single-scope change with no extra constraints",
			manuallyOverridden: false,
		};
	}

	if (criticalPattern.test(text)) {
		score += 4;
		reasons.push("security/reliability-critical domain");
	}
	if (complexPattern.test(text)) {
		score += 3;
		reasons.push("architectural or cross-module scope");
	} else if (moderatePattern.test(text)) {
		score += 1;
		reasons.push("targeted engineering work");
	}

	if (input.criteria.length >= 4) {
		score += 2;
		reasons.push(`${input.criteria.length} acceptance criteria`);
	} else if (input.criteria.length >= 2) {
		score += 1;
		reasons.push(`${input.criteria.length} acceptance criteria`);
	}

	if (input.constraints.length >= 2) {
		score += 1;
		reasons.push(`${input.constraints.length} constraints`);
	}
	if ((input.specSections ?? 0) >= 3) {
		score += 2;
		reasons.push(`multi-section spec (${input.specSections} parts)`);
	}
	if (input.priority === "high") {
		score += 1;
		reasons.push("high priority");
	}
	if ((input.failures ?? 0) >= 2 || (input.strategyChanges ?? 0) >= 2) {
		score += 2;
		reasons.push("prior failed approaches");
	} else if ((input.failures ?? 0) >= 1 || (input.stalls ?? 0) >= 1) {
		score += 1;
		reasons.push("previous stall or failure");
	}

	let level: ComplexityLevel;
	if (score >= 6) level = "critical";
	else if (score >= 4) level = "complex";
	else if (score >= 2) level = "moderate";
	else if (score >= 1) level = "simple";
	else level = "trivial";

	return {
		level,
		reason: reasons.length
			? reasons.join("; ")
			: "Scoped single-step objective",
		manuallyOverridden: false,
	};
}

/**
 * Adaptive ThinkCycle stage selection.
 * Skips unnecessary stages for trivial/simple tasks or when thinking is off.
 */
export function activeStages(
	level: ComplexityLevel,
	mode: Options["mode"],
	thinking: ThinkingMode,
	selfCritique = true,
): CognitivePhase[] {
	if (thinking === "off") {
		return ["understanding", "executing", "verifying"];
	}
	if (thinking === "auto") {
		if (level === "trivial") {
			return ["understanding", "executing", "verifying"];
		}
		if (level === "simple") {
			return ["understanding", "investigating", "executing", "verifying"];
		}
		if (level === "moderate") {
			return selfCritique && mode !== "balanced"
				? [
						"understanding",
						"investigating",
						"deciding",
						"executing",
						"challenging",
						"verifying",
					]
				: [
						"understanding",
						"investigating",
						"deciding",
						"executing",
						"verifying",
					];
		}
	}
	// complex, critical, or thinking === "on" with deep/maximum
	if (mode === "balanced" && level !== "complex" && level !== "critical") {
		return [
			"understanding",
			"investigating",
			"deciding",
			"executing",
			"verifying",
		];
	}
	const full: CognitivePhase[] = [
		"understanding",
		"investigating",
		"hypothesizing",
		"deciding",
		"executing",
	];
	if (selfCritique) full.push("challenging");
	full.push("verifying", "consolidating");
	return full;
}

export function effectiveDepth(
	level: ComplexityLevel,
	configuredMode: Options["mode"],
	thinking: Options["thinking"],
): Options["mode"] {
	if (thinking.mode === "off") return "balanced";
	if (thinking.mode === "on") return configuredMode;
	// auto: adapt depth to complexity while respecting configured mode ceiling/floor
	if (level === "critical") return "maximum";
	if (level === "complex")
		return configuredMode === "maximum" ? "maximum" : "deep";
	if (level === "moderate")
		return configuredMode === "balanced" ? "balanced" : "deep";
	return "balanced";
}

export interface ExecutionDimensions {
	reasoningDepth: Options["mode"];
	autonomy: Options["mode"];
	verificationStrictness: "standard" | "thorough" | "strict";
	explorationFocus: "minimal" | "targeted" | "deep";
}

/**
 * Separate reasoning depth from execution autonomy and verification strictness
 * without introducing breaking configuration options.
 */
export function executionDimensions(
	level: ComplexityLevel,
	taskMode: Options["mode"],
	thinking: Options["thinking"],
): ExecutionDimensions {
	const reasoningDepth = effectiveDepth(level, taskMode, thinking);
	const verificationStrictness =
		level === "critical" || taskMode === "maximum"
			? "strict"
			: level === "complex" || reasoningDepth === "deep"
				? "thorough"
				: "standard";
	const explorationFocus =
		thinking.mode === "off" || level === "trivial"
			? "minimal"
			: level === "complex" ||
					level === "critical" ||
					reasoningDepth === "maximum"
				? "deep"
				: "targeted";
	return {
		reasoningDepth,
		autonomy: taskMode,
		verificationStrictness,
		explorationFocus,
	};
}

export function createCognitiveState(
	input: ComplexityInput,
	settings: Options,
): CognitiveState {
	const complexity = classifyComplexity(input);
	const stages = activeStages(
		complexity.level,
		settings.mode,
		settings.thinking.mode,
		settings.thinking.selfCritique,
	);
	const nextAction =
		stages[1] === "investigating"
			? "Inspect relevant files, symbols, and constraints"
			: "Implement the scoped change and verify";
	return cognitiveStateSchema.parse({
		version: 1,
		phase: "understanding",
		thinkingMode: settings.thinking.mode,
		interpretation: input.objective,
		complexity,
		assumptions: [],
		hypotheses: [],
		decisions: [],
		openQuestions: [],
		risks: [],
		critiques: [],
		nextAction,
		lastUpdated: new Date().toISOString(),
	});
}

export const cognitiveUpdateSchema = z.strictObject({
	phase: cognitivePhase.optional(),
	interpretation: fact.optional(),
	complexity: z
		.strictObject({
			level: complexityLevel,
			reason: fact,
		})
		.optional(),
	assumption: z
		.strictObject({
			id: z
				.string()
				.regex(/^[\w-]{1,32}$/)
				.optional(),
			description: fact,
			status: assumptionStatus.default("unverified"),
		})
		.optional(),
	hypothesis: z
		.strictObject({
			id: z
				.string()
				.regex(/^[\w-]{1,32}$/)
				.optional(),
			claim: fact,
			confidence: z.number().min(0).max(1).default(0.5),
			evidence: z.array(fact).max(12).default([]),
			contradictingEvidence: z.array(fact).max(12).default([]),
			rejectionReason: fact.optional(),
			nextAction: fact.optional(),
			status: hypothesisStatus.default("proposed"),
		})
		.optional(),
	decision: z
		.strictObject({
			id: z
				.string()
				.regex(/^[\w-]{1,32}$/)
				.optional(),
			choice: fact,
			alternatives: z.array(fact).max(8).default([]),
			rationale: fact,
			consequences: z.array(fact).max(8).default([]),
			constraints: z.array(fact).max(8).default([]),
			evidence: z.array(fact).max(12).default([]),
			criteria: z.array(z.int().nonnegative()).max(12).default([]),
			confidence: z.number().min(0).max(1).default(0.75),
			status: decisionStatus.default("active"),
			supersedes: z
				.string()
				.regex(/^[\w-]{1,32}$/)
				.optional(),
		})
		.optional(),
	openQuestion: fact.optional(),
	resolveQuestion: fact.optional(),
	risk: fact.optional(),
	critique: fact.optional(),
	nextAction: fact.optional(),
});
export type CognitiveUpdate = z.infer<typeof cognitiveUpdateSchema>;

export function applyCognitiveUpdate(
	state: CognitiveState,
	raw: unknown,
	maxHypotheses = 5,
): CognitiveState {
	const patch = cognitiveUpdateSchema.parse(raw);

	if (patch.phase) state.phase = patch.phase;
	if (patch.interpretation) state.interpretation = patch.interpretation;
	if (patch.complexity) {
		state.complexity = {
			level: patch.complexity.level,
			reason: patch.complexity.reason,
			manuallyOverridden: true,
		};
	}

	if (patch.assumption) {
		const id = patch.assumption.id ?? `A${state.assumptions.length + 1}`;
		const existing = state.assumptions.find((a) => a.id === id);
		if (existing) {
			existing.description = patch.assumption.description;
			existing.status = patch.assumption.status;
		} else {
			state.assumptions.push({
				id,
				description: patch.assumption.description,
				status: patch.assumption.status,
			});
			state.assumptions = state.assumptions.slice(-16);
		}
	}

	if (patch.hypothesis) {
		const id = patch.hypothesis.id ?? `H${state.hypotheses.length + 1}`;
		const existing = state.hypotheses.find((h) => h.id === id);
		const combinedEvidence = existing
			? [
					...new Set([...existing.evidence, ...patch.hypothesis.evidence]),
				].slice(-12)
			: [...patch.hypothesis.evidence];
		const combinedContra = existing
			? [
					...new Set([
						...(existing.contradictingEvidence ?? []),
						...patch.hypothesis.contradictingEvidence,
					]),
				].slice(-12)
			: [...patch.hypothesis.contradictingEvidence];

		// Guardrail: never confirm a hypothesis without concrete supporting evidence
		let nextStatus: HypothesisStatus = patch.hypothesis.status;
		if (nextStatus === "confirmed" && combinedEvidence.length === 0) {
			nextStatus =
				patch.hypothesis.confidence >= 0.7 ? "supported" : "investigating";
		}

		const rejectionReason =
			nextStatus === "rejected"
				? (patch.hypothesis.rejectionReason ??
					combinedContra.at(-1) ??
					patch.hypothesis.evidence.at(-1) ??
					existing?.rejectionReason)
				: patch.hypothesis.rejectionReason;

		if (existing) {
			existing.claim = patch.hypothesis.claim;
			existing.confidence = patch.hypothesis.confidence;
			existing.status = nextStatus;
			existing.evidence = combinedEvidence;
			existing.contradictingEvidence = combinedContra;
			if (rejectionReason) existing.rejectionReason = rejectionReason;
			if (patch.hypothesis.nextAction)
				existing.nextAction = patch.hypothesis.nextAction;
		} else {
			state.hypotheses.push({
				id,
				claim: patch.hypothesis.claim,
				confidence: patch.hypothesis.confidence,
				evidence: combinedEvidence,
				contradictingEvidence: combinedContra,
				rejectionReason,
				nextAction: patch.hypothesis.nextAction,
				status: nextStatus,
			});
			const limit = Math.max(1, Math.min(12, maxHypotheses));
			if (state.hypotheses.length > limit) {
				// Evict oldest rejected/superseded hypothesis first, else oldest
				const evictIdx = state.hypotheses.findIndex(
					(h) => h.status === "rejected" || h.status === "superseded",
				);
				state.hypotheses.splice(Math.max(evictIdx, 0), 1);
			}
		}
	}

	if (patch.decision) {
		const id = patch.decision.id ?? `D${state.decisions.length + 1}`;
		if (patch.decision.supersedes) {
			const prior = state.decisions.find(
				(d) => d.id === patch.decision?.supersedes,
			);
			if (prior) {
				prior.status = "superseded";
				prior.supersededBy = id;
			}
		}
		const existing = state.decisions.find((d) => d.id === id);
		if (existing) {
			existing.choice = patch.decision.choice;
			existing.alternatives = patch.decision.alternatives;
			existing.rationale = patch.decision.rationale;
			existing.consequences = patch.decision.consequences;
			existing.constraints = patch.decision.constraints;
			existing.evidence = [
				...new Set([...(existing.evidence ?? []), ...patch.decision.evidence]),
			].slice(-12);
			existing.criteria = [
				...new Set([...(existing.criteria ?? []), ...patch.decision.criteria]),
			].slice(-12);
			existing.confidence = patch.decision.confidence;
			existing.status = patch.decision.status;
		} else {
			state.decisions.push({
				id,
				choice: patch.decision.choice,
				alternatives: patch.decision.alternatives,
				rationale: patch.decision.rationale,
				consequences: patch.decision.consequences,
				constraints: patch.decision.constraints,
				evidence: patch.decision.evidence,
				criteria: patch.decision.criteria,
				confidence: patch.decision.confidence,
				status: patch.decision.status,
			});
			state.decisions = state.decisions.slice(-16);
		}
	}

	if (patch.openQuestion && !state.openQuestions.includes(patch.openQuestion)) {
		state.openQuestions = [...state.openQuestions, patch.openQuestion].slice(
			-32,
		);
	}
	if (patch.resolveQuestion) {
		const needle = patch.resolveQuestion.toLowerCase();
		state.openQuestions = state.openQuestions.filter(
			(q) => !q.toLowerCase().includes(needle),
		);
	}
	if (patch.risk && !state.risks.includes(patch.risk)) {
		state.risks = [...state.risks, patch.risk].slice(-32);
	}
	if (patch.critique && !state.critiques.includes(patch.critique)) {
		state.critiques = [...state.critiques, patch.critique].slice(-32);
	}
	if (patch.nextAction) state.nextAction = patch.nextAction;
	state.lastUpdated = new Date().toISOString();
	return state;
}

const GENERIC_ACTIONS =
	/^(?:continue investigating|proceed with implementation|check the results|continue investigation or implementation|continue working|keep going|implement the scoped change and verify|inspect relevant files, symbols, and constraints|investigate relevant files, symbols, and constraints)\.?$/i;

export interface NextActionInput {
	objective: string;
	cognitive?: CognitiveState;
	nextMilestone?: string;
	unverifiedCriterion?: string;
	staleCriterion?: string;
	conflictReason?: string;
	blocker?: string;
}

/**
 * Produce a concrete, actionable next step grounded in current task state.
 * Preserves explicit specific next actions while replacing generic placeholders.
 */
export function deriveNextAction(input: NextActionInput): string {
	const explicit = input.cognitive?.nextAction?.trim();
	if (explicit && !GENERIC_ACTIONS.test(explicit)) {
		return explicit;
	}
	if (input.blocker) {
		return `Resolve blocker: ${input.blocker}`;
	}
	if (input.conflictReason) {
		return `Reconcile specialist conflict before proceeding: ${input.conflictReason}`;
	}
	const activeHyp = input.cognitive?.hypotheses
		.filter(
			(h) =>
				h.status === "investigating" ||
				h.status === "proposed" ||
				h.status === "challenged",
		)
		.toSorted((a, b) => b.confidence - a.confidence)[0];
	if (activeHyp) {
		return activeHyp.nextAction
			? `${activeHyp.id}: ${activeHyp.nextAction}`
			: `Gather direct evidence to test ${activeHyp.id} (${activeHyp.claim.slice(0, 96)})`;
	}
	const openQ = input.cognitive?.openQuestions[0];
	if (openQ) {
		return `Answer open question: ${openQ.slice(0, 120)}`;
	}
	if (input.nextMilestone) {
		return `Execute milestone: ${input.nextMilestone}`;
	}
	if (input.staleCriterion) {
		return `Re-verify stale criterion with fresh check: ${input.staleCriterion}`;
	}
	if (input.unverifiedCriterion) {
		const target =
			input.unverifiedCriterion === input.objective
				? "the active objective"
				: input.unverifiedCriterion;
		return `Verify criterion with observed proof: ${target}`;
	}
	return "Identify the next concrete milestone or verification check";
}

export function critiqueChecklist(
	level: ComplexityLevel,
	mode: Options["mode"],
): string[] {
	const base = [
		"Are all key assumptions verified with direct evidence?",
		"Is this the smallest correct solution consistent with project conventions?",
		"Have edge cases and downstream dependency impacts been checked?",
	];
	if (level === "critical" || level === "complex" || mode === "maximum") {
		base.push(
			"What could make this solution fail under concurrency, recovery, or boundary inputs?",
			"Is verification sufficient to prove the user's actual problem is solved?",
		);
	}
	return base;
}

export function hypothesisSummary(state: CognitiveState) {
	const total = state.hypotheses.length;
	const confirmed = state.hypotheses.filter(
		(h) => h.status === "confirmed",
	).length;
	const rejected = state.hypotheses.filter(
		(h) => h.status === "rejected" || h.status === "superseded",
	).length;
	const unresolved = total - confirmed - rejected;
	return { total, confirmed, rejected, unresolved };
}
