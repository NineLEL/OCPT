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
});
export type Options = z.infer<typeof options>;
export const modes = {
	deep: {
		cycles: 6,
		stalls: 2,
		guide:
			"Plan targeted milestones; check dependencies, verify and refine each change.",
	},
	balanced: {
		cycles: 3,
		stalls: 1,
		guide: "Take one small step, minimize exploration and run a focused check.",
	},
	maximum: {
		cycles: 10,
		stalls: 3,
		guide:
			"Proactively sequence related in-scope items and check broader regressions when justified.",
	},
};
