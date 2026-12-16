import { Rpc } from "@opencode/plugin/rpc";
import { z } from "zod";

const session = z.strictObject({ sessionID: z.string().min(1) });
const tone = z.enum(["success", "warning", "info", "error"]);
const planStepView = z.strictObject({
	index: z.number(),
	label: z.string(),
	done: z.boolean(),
	ready: z.boolean(),
	risk: z.enum(["low", "medium", "high"]),
	depends: z.array(z.number()),
});
const criterionView = z.strictObject({
	index: z.number(),
	label: z.string(),
	verified: z.boolean(),
	status: z.enum(["verified", "stale", "pending"]).optional(),
	staleReason: z.string().optional(),
	summary: z.string().optional(),
	receiptTool: z.string().optional(),
	receiptCheck: z.string().optional(),
	scope: z.array(z.string()).optional(),
});
const hypothesisView = z.strictObject({
	id: z.string(),
	status: z.string(),
	confidence: z.number(),
	claim: z.string(),
	evidence: z.array(z.string()).optional(),
	contradictingEvidence: z.array(z.string()).optional(),
	rejectionReason: z.string().optional(),
	nextAction: z.string().optional(),
});
const decisionView = z.strictObject({
	id: z.string(),
	choice: z.string(),
	rationale: z.string(),
	alternatives: z.array(z.string()),
	consequences: z.array(z.string()),
	evidence: z.array(z.string()),
	confidence: z.number(),
	status: z.string(),
	supersededBy: z.string().optional(),
});
const memoryEvidenceView = z.strictObject({
	type: z.string(),
	reference: z.string(),
	summary: z.string().optional(),
	provenance: z.string().optional(),
	observedAt: z.string(),
});
const memoryView = z.strictObject({
	id: z.string(),
	category: z.string(),
	status: z.string(),
	outcome: z.string().optional(),
	title: z.string(),
	content: z.string(),
	confidence: z.number(),
	tags: z.array(z.string()),
	files: z.array(z.string()),
	symbols: z.array(z.string()),
	evidence: z.array(memoryEvidenceView),
	relatedIds: z.array(z.string()),
	contradictsIds: z.array(z.string()),
	staleReason: z.string().optional(),
	updatedAt: z.string(),
});
const card = z.strictObject({
	active: z.array(z.string()),
	task: z
		.strictObject({
			label: z.string(),
			tone,
			objective: z.string(),
			mode: z.string(),
			phase: z.string(),
			done: z.number(),
			steps: z.number(),
			verified: z.number(),
			criteria: z.number(),
			staleCriteria: z.number().optional(),
			cycle: z.number(),
			limit: z.number(),
			focus: z.string(),
			hint: z.string(),
			nextAction: z.string().optional(),
			sections: z.number(),
			strategy: z.number(),
			recent: z.number().optional(),
			cost: z.number().optional(),
			cacheLow: z.boolean().optional(),
			budget: z.string().optional(),
			complexity: z.string().optional(),
			cognitivePhase: z.string().optional(),
			thinkingMode: z.string().optional(),
			hypotheses: z.number().optional(),
			confirmedHypotheses: z.number().optional(),
			openQuestions: z.number().optional(),
			risksCount: z.number().optional(),
			memories: z.number().optional(),
			delegations: z.number().optional(),
			activeWorkers: z.number().optional(),
			completedWorkers: z.number().optional(),
			unresolvedConflicts: z.number().optional(),
			specChanged: z.boolean().optional(),
			canPause: z.boolean().optional(),
			canResume: z.boolean().optional(),
			canVerify: z.boolean().optional(),
			canStop: z.boolean().optional(),
			sparkline: z.array(z.number().nullable()).optional(),
			planPreview: z.array(planStepView).optional(),
			criteriaPreview: z.array(criterionView).optional(),
			activeHypotheses: z.array(hypothesisView).optional(),
		})
		.nullable(),
});
const inspection = z.strictObject({
	task: z
		.strictObject({
			id: z.string(),
			label: z.string(),
			tone,
			objective: z.string(),
			description: z.string(),
			mode: z.string(),
			phase: z.string(),
			done: z.number(),
			steps: z.number(),
			verified: z.number(),
			criteria: z.number(),
			staleCriteria: z.number(),
			cycle: z.number(),
			limit: z.number(),
			focus: z.string(),
			hint: z.string(),
			nextAction: z.string(),
			waitingReason: z.string().optional(),
			specKind: z.string().optional(),
			specSections: z.number(),
			specChanged: z.boolean(),
			strategyChanges: z.number(),
			strategyReason: z.string().optional(),
			strategyLast: z.string().optional(),
			planHistory: z.array(
				z.strictObject({
					at: z.number(),
					reason: z.string(),
					steps: z.number(),
				}),
			),
			plan: z.array(planStepView),
			criteriaList: z.array(criterionView),
			blockers: z.array(z.string()),
			discoveries: z.array(z.string()),
			decisions: z.array(z.string()),
			checkpointCount: z.number(),
			lastCheckpoint: z.string().optional(),
			events: z.array(
				z.strictObject({
					at: z.number(),
					kind: z.string(),
					detail: z.string(),
				}),
			),
			canPause: z.boolean(),
			canResume: z.boolean(),
			canVerify: z.boolean(),
			canStop: z.boolean(),
		})
		.nullable(),
	cognitive: z
		.strictObject({
			thinkingMode: z.string(),
			phase: z.string(),
			complexity: z.string(),
			reason: z.string(),
			nextAction: z.string(),
			assumptions: z.array(
				z.strictObject({
					id: z.string(),
					description: z.string(),
					status: z.string(),
				}),
			),
			hypotheses: z.array(hypothesisView),
			decisions: z.array(decisionView),
			openQuestions: z.array(z.string()),
			risks: z.array(z.string()),
		})
		.nullable(),
	delegations: z.array(
		z.strictObject({
			id: z.string(),
			role: z.string(),
			status: z.string(),
			goal: z.string(),
			scope: z.array(z.string()),
			summary: z.string().optional(),
			confidence: z.number().optional(),
			evidenceQuality: z.string().optional(),
			findings: z.array(z.string()),
			evidence: z.array(z.string()),
			risks: z.array(z.string()),
			recommendations: z.array(z.string()),
			unresolvedQuestions: z.array(z.string()),
			conflictResolved: z.boolean().optional(),
		}),
	),
	conflicts: z.array(
		z.strictObject({
			taskIds: z.tuple([z.string(), z.string()]),
			roles: z.tuple([z.string(), z.string()]),
			topic: z.string(),
			reason: z.string(),
			evidenceA: z.array(z.string()),
			evidenceB: z.array(z.string()),
			severity: z.string(),
			resolved: z.boolean(),
		}),
	),
	diagnostics: z.array(
		z.strictObject({
			kind: z.string(),
			severity: z.string(),
			message: z.string(),
			why: z.string(),
			recommendation: z.string(),
		}),
	),
	specialists: z.strictObject({
		auto: z.boolean(),
		items: z.array(
			z.strictObject({
				name: z.string(),
				state: z.enum(["active", "ready", "disabled"]),
				uses: z.array(z.string()),
			}),
		),
		recent: z.array(
			z.strictObject({
				name: z.string(),
				reason: z.string(),
			}),
		),
	}),
	brain: z.strictObject({
		total: z.number(),
		limit: z.number(),
		byCategory: z.record(z.string(), z.number()),
		byStatus: z.record(z.string(), z.number()),
		pruneCount: z.number(),
		recent: z.array(memoryView),
	}),
	telemetry: z.strictObject({
		steps: z.number(),
		input: z.number(),
		output: z.number(),
		read: z.number(),
		write: z.number(),
		cost: z.number().optional(),
		priced: z.number(),
		rolling: z.number().optional(),
		cacheLow: z.boolean(),
		sparkline: z.array(z.number().nullable()),
		budget: z.string().optional(),
		continuations: z.number(),
		delegationCount: z.number(),
		verifiedCount: z.number(),
		staleCount: z.number(),
		durationMs: z.number().optional(),
		sessionCalls: z.number(),
		failures: z.number(),
		loops: z.number(),
		repeatedReads: z.number(),
		repeatedSearches: z.number(),
		topTools: z.array(
			z.strictObject({
				name: z.string(),
				ms: z.number(),
			}),
		),
	}),
	history: z.array(
		z.strictObject({
			id: z.string(),
			label: z.string(),
			tone,
			objective: z.string(),
			mode: z.string(),
			done: z.number(),
			steps: z.number(),
			verified: z.number(),
			criteria: z.number(),
			currentSession: z.boolean(),
			resumable: z.boolean(),
		}),
	),
});
const actionInput = z.strictObject({
	sessionID: z.string().min(1),
	command: z.string().min(1).max(4000),
});
const actionOutput = z.strictObject({
	ok: z.boolean(),
	title: z.string(),
	text: z.string(),
});
const brainSearchInput = z.strictObject({
	sessionID: z.string().min(1),
	query: z.string().max(400).default(""),
	category: z.string().max(40).optional(),
	status: z.string().max(40).optional(),
	limit: z.int().min(1).max(64).default(48),
});
const brainSearchOutput = z.strictObject({
	total: z.number(),
	results: z.array(memoryView),
});
const inspectTaskInput = z.strictObject({
	sessionID: z.string().min(1),
	taskId: z.string().min(1).max(128),
});
const inspectTaskOutput = z.strictObject({
	found: z.boolean(),
	report: z.string(),
	title: z.string(),
});
export type Card = z.infer<typeof card>;
export type Inspection = z.infer<typeof inspection>;
export type MemoryView = z.infer<typeof memoryView>;
export type HypothesisView = z.infer<typeof hypothesisView>;
export type DecisionView = z.infer<typeof decisionView>;
export type ActionResult = z.infer<typeof actionOutput>;
export type BrainSearchResult = z.infer<typeof brainSearchOutput>;
export type InspectTaskResult = z.infer<typeof inspectTaskOutput>;
export const channel = Rpc.define({
	id: "ocpt",
	methods: {
		sidebar: { input: session, output: card },
		inspect: { input: session, output: inspection },
		action: { input: actionInput, output: actionOutput },
		brainSearch: { input: brainSearchInput, output: brainSearchOutput },
		inspectTask: { input: inspectTaskInput, output: inspectTaskOutput },
	},
	events: {
		changed: { schema: session },
		notice: {
			schema: {
				type: "object",
				properties: {
					sessionID: { type: "string" },
					text: { type: "string" },
					title: { type: "string" },
					error: { type: "boolean" },
				},
				required: ["sessionID", "text"],
				additionalProperties: false,
			},
		},
	},
});
