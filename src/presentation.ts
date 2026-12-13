import { modes } from "./config.js";
import type { Card } from "./rpc.js";
import type { Runtime } from "./runtime.js";
import { terminal, type Task } from "./state.js";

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
	const next = t.plan.find(
		(step) => !step.done && step.depends.every((i) => t.plan[i]?.done),
	);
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
		label: paused ? "Paused" : labels[t.status],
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
	};
}
export function sidebar(r: Runtime, id: string, task?: Task): Card {
	const s = r.sessions.get(id);
	const view = task ? taskView(task, r.settings.maxCycles) : null;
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

export const help = [
	"Start a task",
	"  /ocpt start <objective>    Begin persistent work",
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
	"Specialists",
	"  capabilities · enable <name> · disable <name>",
	"  auto on|off                Route by intent",
	"",
	"Prefix each command with /ocpt.",
].join("\n");
