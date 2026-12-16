import type { Name } from "./config.js";

export const TEMPLATE_NAMES = [
	"bugfix",
	"feature",
	"refactor",
	"audit",
	"migration",
] as const;

export type TemplateName = (typeof TEMPLATE_NAMES)[number];

export interface TaskTemplate {
	readonly name: TemplateName;
	readonly label: string;
	readonly description: string;
	readonly specialists: readonly Name[];
	readonly constraints: readonly string[];
	readonly criteria: (objective: string) => string[];
	readonly milestones: (objective: string) => Array<{
		label: string;
		depends: number[];
		risk: "low" | "medium" | "high";
	}>;
}

export const TEMPLATES: Record<TemplateName, TaskTemplate> = {
	bugfix: {
		name: "bugfix",
		label: "Bug Fix",
		description:
			"Reproduce, isolate root cause, apply minimal fix, verify regression tests",
		specialists: ["TestMind"],
		constraints: [
			"Keep the fix minimal and scoped to the root cause",
			"Add or update a failing-before/passing-after regression test",
		],
		criteria: (obj) => [
			`Root cause isolated and resolved: ${obj.slice(0, 120)}`,
			"Targeted regression tests pass without regressions",
		],
		milestones: () => [
			{
				label: "Reproduce the bug and observe failing behavior",
				depends: [],
				risk: "low",
			},
			{
				label: "Isolate root cause and confirm hypothesis with evidence",
				depends: [0],
				risk: "medium",
			},
			{ label: "Implement minimal scoped fix", depends: [1], risk: "medium" },
			{
				label: "Verify regression test and type/lint checks pass",
				depends: [2],
				risk: "low",
			},
		],
	},
	feature: {
		name: "feature",
		label: "Feature",
		description:
			"Design contract & edge cases, implement core logic, add tests",
		specialists: ["TestMind"],
		constraints: [
			"Follow existing codebase conventions and public contracts",
			"Cover happy path and edge cases with automated checks",
		],
		criteria: (obj) => [
			`Feature implemented as specified: ${obj.slice(0, 120)}`,
			"Automated tests and type/lint checks pass",
		],
		milestones: () => [
			{
				label: "Map integration points, contracts and edge cases",
				depends: [],
				risk: "low",
			},
			{
				label: "Implement core feature behavior",
				depends: [0],
				risk: "medium",
			},
			{
				label: "Add automated test coverage and verify checks pass",
				depends: [1],
				risk: "low",
			},
		],
	},
	refactor: {
		name: "refactor",
		label: "Refactor",
		description:
			"Map boundaries, refactor incrementally, prove zero behavior regression",
		specialists: ["ArchGuard"],
		constraints: [
			"Preserve external behavior and public interfaces unless explicitly specified",
			"Avoid unrelated churn outside the target module boundaries",
		],
		criteria: (obj) => [
			`Scoped refactor completed cleanly: ${obj.slice(0, 120)}`,
			"Existing tests and typecheck pass with zero behavioral regressions",
		],
		milestones: () => [
			{
				label: "Map current module boundaries, callers and baseline checks",
				depends: [],
				risk: "low",
			},
			{
				label: "Apply incremental scoped refactor",
				depends: [0],
				risk: "high",
			},
			{
				label: "Review diff and verify full regression suite passes",
				depends: [1],
				risk: "medium",
			},
		],
	},
	audit: {
		name: "audit",
		label: "Read-Only Audit",
		description:
			"Evidence-backed architecture, security, or diff review without edits",
		specialists: ["ReviewPilot", "ArchGuard"],
		constraints: [
			"Read-only investigation; make no source edits unless explicitly authorized",
			"Ground every finding in concrete file:line or tool evidence",
		],
		criteria: (obj) => [
			`Evidence-backed audit findings reported: ${obj.slice(0, 120)}`,
		],
		milestones: () => [
			{
				label: "Inspect target scope, boundaries and recent diffs",
				depends: [],
				risk: "low",
			},
			{
				label: "Validate candidate risks and edge cases with evidence",
				depends: [0],
				risk: "low",
			},
			{
				label: "Synthesize prioritized findings and concrete recommendations",
				depends: [1],
				risk: "low",
			},
		],
	},
	migration: {
		name: "migration",
		label: "Migration",
		description:
			"Inventory compatibility, migrate incrementally, verify legacy & new paths",
		specialists: ["ArchGuard", "TestMind"],
		constraints: [
			"Preserve backward compatibility or document explicit breaking changes",
			"Verify both legacy and migrated paths before completion",
		],
		criteria: (obj) => [
			`Migration completed safely: ${obj.slice(0, 120)}`,
			"Compatibility and regression checks pass",
		],
		milestones: () => [
			{
				label:
					"Inventory affected schemas, callers and compatibility boundaries",
				depends: [],
				risk: "medium",
			},
			{
				label: "Implement migration path with safe fallback or validation",
				depends: [0],
				risk: "high",
			},
			{
				label: "Verify migrated and legacy compatibility tests pass",
				depends: [1],
				risk: "medium",
			},
		],
	},
};

export function isTemplateName(value: string): value is TemplateName {
	return (TEMPLATE_NAMES as readonly string[]).includes(value);
}

/**
 * Parse an optional leading `--template <name>` or `-t <name>` flag from `/ocpt start` arguments.
 */
export function parseTemplatePrefix(arg: string): {
	template?: TaskTemplate;
	invalidName?: string;
	remainder: string;
} {
	const match = arg
		.trim()
		.match(/^(?:--template|-t)\s+(\S+)(?:\s+([\s\S]*))?$/i);
	if (!match) return { remainder: arg };
	const rawName = (match[1] ?? "").toLowerCase();
	const remainder = (match[2] ?? "").trim();
	if (!isTemplateName(rawName)) {
		return { invalidName: rawName, remainder };
	}
	return { template: TEMPLATES[rawName], remainder };
}
