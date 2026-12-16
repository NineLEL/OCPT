import { hypothesisSummary } from "./cognitive.js";
import { modes, type Options } from "./config.js";
import type { Metrics } from "./observe.js";
import { budgetLabel, cacheWarning, rolling, rate } from "./usage.js";
import type { Card } from "./rpc.js";
import type { Runtime } from "./runtime.js";
import { ready, terminal, type Task } from "./state.js";

export const labels = {
	CREATED: "Created",
	PLANNING: "Planning",
	IN_PROGRESS: "In progress",
	VERIFYING: "Verifying",
	WAITING: "Waiting",
	BLOCKED: "Blocked",
	COMPLETED: "Completed",
	CANCELLED: "Cancelled",
	FAILED: "Failed",
};
const phases = {
	plan: "Plan",
	act: "Work",
	observe: "Review",
	evaluate: "Check",
	checkpoint: "Save",
	rest: "",
	finish: "",
};

// Keep task-provided text on one line, including in the terminal renderer.
export function line(value: string, limit = 600) {
	const clean = value
		.replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
	return clean.length <= limit
		? clean
		: `${Array.from(clean)
				.slice(0, limit - 1)
				.join("")}…`;
}
export function taskView(
	t: Task,
	maxCycles?: number,
): NonNullable<Card["task"]> {
	const closed = terminal(t),
		paused = t.waiting?.reason === "Paused by user";
	const next = t.plan[ready(t)[0] ?? -1];
	const inspect =
		t.recovery.uncertain || (!!t.waiting && !!t.recovery.pending.length);
	let focus = "";
	if (!closed) {
		if (inspect) focus = "Inspect the previous action before retrying.";
		else if (t.waiting && !paused) focus = t.waiting.reason;
		else if (next) focus = `Next: ${next.label}`;
		else if (t.plan.length || t.status === "VERIFYING")
			focus = "Verify the remaining criteria";
		else if (t.phase === "plan") focus = "Plan the first step";
	}
	return {
		label: paused
			? "Paused"
			: t.strategy.reason && !closed && !t.waiting
				? "Adapting"
				: labels[t.status],
		strategy: t.strategy.changes,
		sections: t.spec?.sections.length ?? 0,
		tone:
			t.status === "COMPLETED"
				? "success"
				: t.status === "FAILED" || t.status === "BLOCKED"
					? "error"
					: t.waiting || inspect
						? "warning"
						: "info",
		objective: line(t.objective, 112),
		mode: t.mode.charAt(0).toUpperCase() + t.mode.slice(1),
		phase: t.status === "IN_PROGRESS" ? phases[t.phase] : "",
		done: t.plan.filter((step) => step.done).length,
		steps: t.plan.length,
		verified: t.evidence.length,
		criteria: t.criteria.length,
		cycle: t.round,
		limit: maxCycles ?? modes[t.mode].cycles,
		focus: line(focus, 96),
		hint: t.waiting ? line(t.waiting.condition.replace(/^User: /, ""), 80) : "",
		complexity: t.cognitive?.complexity.level,
		cognitivePhase: t.cognitive?.phase,
		hypotheses: t.cognitive ? hypothesisSummary(t.cognitive).total : undefined,
		confirmedHypotheses: t.cognitive
			? hypothesisSummary(t.cognitive).confirmed
			: undefined,
		delegations: t.delegations.length || undefined,
	};
}
export function sidebar(r: Runtime, id: string, task?: Task): Card {
	const s = r.sessions.get(id);
	const view = task ? taskView(task, r.settings.maxCycles) : null;
	if (view && task) {
		view.budget = budgetLabel(task.usage, r.settings) || undefined;
		view.cacheLow = cacheWarning(task.usage, r.settings.cacheWarningPercent);
		view.recent = rolling(task.usage);
		view.cost =
			task.usage.priced === task.usage.steps && task.usage.steps
				? task.usage.cost
				: undefined;
		if (s?.relevantMemories.length) {
			view.memories = s.relevantMemories.length;
		}
	}
	if (view && task && !s?.task && !terminal(task) && !task.waiting) {
		view.label = "Interrupted";
		view.tone = "warning";
		view.phase = "";
		view.focus = "Check the last action before continuing.";
		view.hint = "/ocpt resume";
	}
	return { active: [...(s?.router.active.keys() ?? [])], task: view };
}

export function describe(t: Task, maxCycles?: number) {
	const v = taskView(t, maxCycles);
	return [
		`${v.label} · ${v.mode} · ${v.cycle}/${v.limit} continuations`,
		line(t.objective),
		...(t.spec
			? [`Source   ${t.spec.kind} · ${v.sections} sections · /ocpt spec`]
			: []),
		...(t.strategy.reason ? [`Replan   ${t.strategy.reason}`] : []),
		...(v.strategy
			? [
					`Strategy changes   ${v.strategy} · ${line(t.strategy.last ?? "Scope amended")}`,
				]
			: []),
		"",
		v.steps ? `Plan   ${v.done}/${v.steps} steps` : "Plan   No milestones set",
		...t.plan.map((step) => `${step.done ? "✓" : "○"}  ${line(step.label)}`),
		"",
		`Verification   ${v.verified}/${v.criteria} criteria`,
		...t.criteria.map(
			(c, i) =>
				`${t.evidence.some((e) => e.criterion === i) ? "✓" : "○"}  ${i}  ${c === t.objective ? "Verify the objective" : line(c)}`,
		),
		"",
		...(t.waiting
			? [`Resume: ${line(t.waiting.condition.replace(/^User: /, ""))}`]
			: []),
		...(t.waiting && t.waiting.reason !== t.checkpoints.at(-1)?.reason
			? [`Reason: ${line(t.waiting.reason)}`]
			: []),
		...(t.recovery.uncertain
			? ["Inspect the previous action before retrying."]
			: []),
		`Checkpoint   ${line(t.checkpoints.at(-1)?.reason ?? "None")}`,
		`Task ID   ${t.id}`,
	].join("\n");
}

export function usageReport(
	t: Task | undefined,
	m: Metrics,
	settings: Options,
) {
	const u = t?.usage;
	const recent = u && rolling(u);
	const session = [...m.calls.values()].reduce((a, b) => a + b, 0);
	return [
		"Objective · observed model steps",
		...(u?.steps
			? [
					`${u.steps} requests · ${u.input} uncached · ${u.output} output`,
					`${u.read} cached · ${u.write} cache writes`,
					u.priced
						? `Cost $${u.cost.toFixed(5)} · ${u.priced}/${u.steps} priced`
						: "Cost unavailable",
					recent === undefined
						? "Cache unavailable"
						: `Rolling cache ${recent.toFixed(1)}% · last ${u.window.length}`,
					u.window
						.map((x) =>
							rate(x) === undefined ? "–" : `${rate(x)?.toFixed(0)}%`,
						)
						.join("  "),
					cacheWarning(u, settings.cacheWarningPercent)
						? "Low cache reuse across 3 consecutive requests"
						: "",
				]
			: ["No step usage reported yet."]),
		...(u && budgetLabel(u, settings)
			? [`Budget   ${budgetLabel(u, settings)}`]
			: []),
		"Session · observed tools since load",
		`${session} calls · ${m.failures} errors · ${m.loops} loops`,
		`${m.repeatedReads} repeated reads · ${m.repeatedSearches} repeated searches`,
		...[...m.toolMs]
			.sort((a, b) => b[1] - a[1])
			.slice(0, 6)
			.map(([name, ms]) => `${name}   ${Math.round(ms)} ms`),
	]
		.filter(Boolean)
		.join("\n");
}

export const help = [
	"Start a task",
	"  /ocpt start <objective>    Begin persistent work",
	"  /ocpt start @SPEC.md       Or @issue://owner/repo/42",
	"  /ocpt capture              Last user text only",
	"  /ocpt spec [index|check]   Read or compare scope",
	"  /ocpt amend <replacement>  Replace paused scope",
	"  /ocpt usage                Objective cost and cache trend",
	"  /ocpt status               Plan, checks and blockers",
	"  /ocpt history              Recent task IDs",
	"  /ocpt cache                Session token usage",
	"",
	"Control the run",
	"  pause · resume [task-id] · stop",
	"  mode deep|balanced|maximum",
	"  schedule <ISO time>        Maximum mode only",
	"",
	"Verify the result",
	"  verify                     Check remaining criteria",
	"  attest <index> <evidence>  Record a manual check",
	"",
	"Cognitive & memory",
	"  think [auto|on|off]        Inspect or set thinking mode",
	"  memory [search|show|forget|prune]  Workspace Project Brain",
	"",
	"Specialists",
	"  capabilities · enable <name> · disable <name>",
	"  auto on|off                Route by intent",
	"",
	"Prefix each command with /ocpt.",
].join("\n");
