import { z } from "zod";

export const mode = z.enum(["deep", "balanced", "maximum"]);
export const capability = z.enum([
	"ArchGuard",
	"ReviewPilot",
	"TestMind",
	"DevFlow",
	"SupplyGuard",
	"AgentScope",
]);
export type Name = z.infer<typeof capability>;
const count = z.int().min(1).max(100);
export const thinkingMode = z.enum(["auto", "on", "off"]);
export type ThinkingMode = z.infer<typeof thinkingMode>;
export const thinkingOptions = z.strictObject({
	mode: thinkingMode.default("auto"),
	defaultDepth: mode.default("balanced"),
	maxHypotheses: z.int().min(1).max(12).default(5),
	selfCritique: z.boolean().default(true),
	persistWorkingMemory: z.boolean().default(true),
});
export const delegationMode = z.enum(["auto", "manual", "off"]);
export const delegationOptions = z.strictObject({
	enabled: z.boolean().default(true),
	mode: delegationMode.default("auto"),
	maxConcurrentWorkers: z.int().min(1).max(8).default(3),
	maxWorkersPerObjective: z.int().min(1).max(20).default(5),
	maxRetriesPerWorker: z.int().min(0).max(3).default(1),
	allowParallelInvestigations: z.boolean().default(true),
	allowParallelImplementations: z.boolean().default(false),
	requireEvidence: z.boolean().default(true),
});
export const checkCategory = z.enum([
	"test",
	"typecheck",
	"lint",
	"build",
	"check",
	"validate",
]);
export const verificationOptions = z.strictObject({
	extraChecks: z
		.array(
			z.strictObject({
				prefix: z.string().trim().min(2).max(80),
				category: checkCategory,
			}),
		)
		.max(20)
		.default([]),
	sharedConfigPatterns: z
		.array(z.string().trim().min(1).max(120))
		.max(24)
		.default([]),
});
export const guardrailOptions = z.strictObject({
	allowHighImpact: z
		.array(z.string().trim().min(2).max(80))
		.max(16)
		.default([]),
	extraHighImpact: z
		.array(z.string().trim().min(2).max(80))
		.max(16)
		.default([]),
});
export const options = z.strictObject({
	mode: mode.default("deep"),
	auto: z.boolean().default(true),
	enabled: z.array(capability).max(6).default([]),
	disabled: z.array(capability).max(6).default([]),
	maxCycles: count.optional(),
	maxFailures: count.default(2),
	maxStalls: count.optional(),
	budgetMinutes: z.number().positive().max(1440).optional(),
	maxUncachedInput: z.int().positive().optional(),
	maxCostUSD: z.number().positive().optional(),
	cacheWarningPercent: z.number().min(0).max(100).default(50),
	githubRepository: z
		.string()
		.regex(/^[\w-]+\/[\w.-]+$/)
		.optional(),
	thinking: thinkingOptions.default(() => thinkingOptions.parse({})),
	delegation: delegationOptions.default(() => delegationOptions.parse({})),
	verification: verificationOptions.default(() =>
		verificationOptions.parse({}),
	),
	guardrails: guardrailOptions.default(() => guardrailOptions.parse({})),
});
export type Options = z.infer<typeof options>;
export const modes = {
	deep: {
		cycles: 6,
		stalls: 2,
		guide:
			"Investigate thoroughly, track competing hypotheses when uncertain, compare alternatives, challenge assumptions, and verify each change.",
	},
	balanced: {
		cycles: 3,
		stalls: 1,
		guide:
			"Keep exploration targeted, track key assumptions, take one small step, and run a focused check.",
	},
	maximum: {
		cycles: 10,
		stalls: 3,
		guide:
			"Use the full ThinkCycle when justified: broad evidence gathering, adversarial self-critique, specialist perspectives, and strong regression checks.",
	},
};
