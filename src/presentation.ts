import type { ProjectMemory } from "./brain.js";
import { manifest } from "./capabilities/registry.js";
import { deriveNextAction, hypothesisSummary } from "./cognitive.js";
import { capability, modes, type Options } from "./config.js";
import { assessEvidenceQuality, detectConflicts } from "./delegation.js";
import { diagnose } from "./diagnostics.js";
import { Metrics } from "./observe.js";
import type { Card, Inspection, MemoryView } from "./rpc.js";
import type { Runtime } from "./runtime.js";
import { ready, running, terminal, type Task } from "./state.js";
import { budgetLabel, cacheWarning, rate, rolling } from "./usage.js";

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

function buildPlanViews(t: Task) {
	const readySet = new Set(ready(t));
	return t.plan.map((step, index) => ({
		index,
		label: line(step.label, 96),
		done: step.done,
		ready: readySet.has(index),
		risk: step.risk,
		depends: step.depends,
	}));
}

function buildCriteriaViews(t: Task) {
	return t.criteria.map((c, index) => {
		const ev = t.evidence.find((e) => e.criterion === index);
		const isFresh = Boolean(ev && (ev.status ?? "verified") === "verified");
		const status: "verified" | "stale" | "pending" = isFresh
			? "verified"
			: ev?.status === "stale"
				? "stale"
				: "pending";
		return {
			index,
			label: c === t.objective ? "Verify the objective" : line(c, 96),
			verified: isFresh,
			status,
			...(ev?.staleReason ? { staleReason: line(ev.staleReason, 100) } : {}),
			...(ev?.summary ? { summary: line(ev.summary, 112) } : {}),
			...(ev?.receipt?.tool ? { receiptTool: ev.receipt.tool } : {}),
			...(ev?.receipt?.check ? { receiptCheck: ev.receipt.check } : {}),
			...(ev?.scope?.length ? { scope: ev.scope.slice(0, 4) } : {}),
		};
	});
}

function selectPlanPreview(t: Task) {
	const all = buildPlanViews(t);
	if (all.length <= 4) return all;
	const pending = all.filter((s) => !s.done);
	const recentDone = all.filter((s) => s.done).slice(-1);
	const merged = [...recentDone, ...pending.slice(0, 4 - recentDone.length)];
	return merged.length ? merged : all.slice(-4);
}

function buildSparkline(t: Task) {
	if (!t.usage.window.length) return undefined;
	return t.usage.window.map((sample) => {
		const value = rate(sample);
		return value === undefined ? null : Math.round(value);
	});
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
	const activeWorkers = t.delegations.filter(
		(d) => d.status === "running" || d.status === "waiting",
	).length;
	const completedWorkers = t.delegations.filter(
		(d) => d.status === "completed",
	).length;
	const unresolvedConflicts = detectConflicts(t.delegations).filter(
		(c) => !c.resolved,
	).length;
	const freshVerified = t.evidence.filter(
		(e) => (e.status ?? "verified") === "verified",
	).length;
	const staleCriteria = t.evidence.filter((e) => e.status === "stale").length;
	const activeHypotheses = t.cognitive?.hypotheses
		.filter((h) => h.status !== "rejected" && h.status !== "superseded")
		.slice(0, 3)
		.map((h) => ({
			id: h.id,
			status: h.status,
			confidence: h.confidence,
			claim: line(h.claim, 80),
		}));
	const sparkline = buildSparkline(t);
	const planPreview = t.plan.length ? selectPlanPreview(t) : undefined;
	const criteriaPreview = t.criteria.length
		? buildCriteriaViews(t).slice(0, 4)
		: undefined;
	const nextAction = !closed
		? line(
				deriveNextAction({
					objective: t.objective,
					cognitive: t.cognitive,
					nextMilestone: next?.label,
					blocker: t.blockers[0],
				}),
				112,
			)
		: "";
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
		verified: freshVerified,
		criteria: t.criteria.length,
		staleCriteria: staleCriteria || undefined,
		cycle: t.round,
		limit: maxCycles ?? modes[t.mode].cycles,
		focus: line(focus, 96),
		hint: t.waiting ? line(t.waiting.condition.replace(/^User: /, ""), 80) : "",
		nextAction: nextAction || undefined,
		complexity: t.cognitive?.complexity.level,
		cognitivePhase: t.cognitive?.phase,
		thinkingMode: t.cognitive?.thinkingMode,
		hypotheses: t.cognitive ? hypothesisSummary(t.cognitive).total : undefined,
		confirmedHypotheses: t.cognitive
			? hypothesisSummary(t.cognitive).confirmed
			: undefined,
		openQuestions: t.cognitive?.openQuestions.length || undefined,
		risksCount: t.cognitive?.risks.length || undefined,
		delegations: t.delegations.length || undefined,
		activeWorkers: activeWorkers || undefined,
		completedWorkers: completedWorkers || undefined,
		unresolvedConflicts: unresolvedConflicts || undefined,
		specChanged: t.spec?.changed || undefined,
		canPause: !closed && running(t),
		canResume: !closed && !!t.waiting,
		canVerify: !closed && freshVerified < t.criteria.length,
		canStop: !closed,
		sparkline,
		planPreview,
		criteriaPreview,
		activeHypotheses: activeHypotheses?.length ? activeHypotheses : undefined,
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
		view.canPause = false;
		view.canResume = true;
	}
	return { active: [...(s?.router.active.keys() ?? [])], task: view };
}

export function toMemoryView(entry: ProjectMemory): MemoryView {
	return {
		id: entry.id,
		category: entry.category,
		status: entry.status,
		outcome: entry.outcome,
		title: line(entry.title, 104),
		content: line(entry.content, 360),
		confidence: entry.confidence,
		tags: entry.tags.slice(0, 8),
		files: entry.files.slice(0, 8),
		symbols: entry.symbols.slice(0, 8),
		evidence: entry.evidence.slice(0, 6).map((ev) => ({
			type: ev.type,
			reference: line(ev.reference, 140),
			summary: ev.summary ? line(ev.summary, 140) : undefined,
			provenance: ev.provenance,
			observedAt: ev.observedAt,
		})),
		relatedIds: entry.relatedIds.slice(0, 6),
		contradictsIds: entry.contradictsIds.slice(0, 6),
		staleReason: entry.staleReason ? line(entry.staleReason, 140) : undefined,
		updatedAt: entry.updatedAt,
	};
}

export async function inspectSession(
	r: Runtime,
	id: string,
	task: Task | undefined,
	allTasks: Task[],
): Promise<Inspection> {
	const s = r.sessions.get(id);
	const view = task ? taskView(task, r.settings.maxCycles) : null;
	const interrupted = Boolean(
		view && task && !s?.task && !terminal(task) && !task.waiting,
	);
	if (interrupted && view) {
		view.label = "Interrupted";
		view.tone = "warning";
		view.phase = "";
		view.focus = "Check the last action before continuing.";
		view.hint = "/ocpt resume";
		view.canPause = false;
		view.canResume = true;
	}
	const brainSnap = await r.brain.inspectSnapshot(48).catch(() => ({
		total: 0,
		limit: 256,
		byCategory: {},
		byStatus: {},
		pruneCount: 0,
		recent: [],
	}));
	const activeSet = new Set(s?.router.active.keys() ?? []);
	const disabledSet = new Set(s?.router.disabled ?? r.settings.disabled);
	const auto = s?.router.auto ?? r.settings.auto;
	const m = s?.metrics;
	const sessionCalls = m ? [...m.calls.values()].reduce((a, b) => a + b, 0) : 0;
	const topTools = m
		? [...m.toolMs]
				.sort((a, b) => b[1] - a[1])
				.slice(0, 6)
				.map(([name, ms]) => ({ name, ms: Math.round(ms) }))
		: [];
	const u = task?.usage;
	const conflicts = task ? detectConflicts(task.delegations) : [];
	const diags = task
		? diagnose(task, m ?? new Metrics(), r.settings, {
				hasCodeGraph: s?.capabilities?.codegraph,
				hasInspect: s?.capabilities?.aft.inspect,
				memories: s?.relevantMemories,
			})
		: [];
	const staleCount = task
		? task.evidence.filter((e) => e.status === "stale").length
		: 0;
	const verifiedCount = task
		? task.evidence.filter((e) => (e.status ?? "verified") === "verified")
				.length
		: 0;

	return {
		task:
			task && view
				? {
						id: task.id,
						label: view.label,
						tone: view.tone,
						objective: line(task.objective, 220),
						description: line(task.description, 320),
						mode: view.mode,
						phase: view.phase,
						done: view.done,
						steps: view.steps,
						verified: view.verified,
						criteria: view.criteria,
						staleCriteria: staleCount,
						cycle: view.cycle,
						limit: view.limit,
						focus: view.focus,
						hint: view.hint,
						nextAction: view.nextAction ?? view.focus ?? "",
						waitingReason: task.waiting
							? line(task.waiting.reason, 160)
							: undefined,
						specKind: task.spec?.kind,
						specSections: task.spec?.sections.length ?? 0,
						specChanged: Boolean(task.spec?.changed),
						strategyChanges: task.strategy.changes,
						strategyReason: task.strategy.reason
							? line(task.strategy.reason, 160)
							: undefined,
						strategyLast: task.strategy.last
							? line(task.strategy.last, 160)
							: undefined,
						planHistory: (task.strategy.history ?? [])
							.slice(-8)
							.map((entry) => ({
								at: entry.at,
								reason: line(entry.reason, 140),
								steps: entry.steps,
							})),
						plan: buildPlanViews(task),
						criteriaList: buildCriteriaViews(task),
						blockers: task.blockers.slice(-6).map((b) => line(b, 160)),
						discoveries: task.discoveries.slice(-6).map((d) => line(d, 160)),
						decisions: task.decisions.slice(-6).map((d) => line(d, 160)),
						checkpointCount: task.checkpoints.length,
						lastCheckpoint: (() => {
							const reason = task.checkpoints.at(-1)?.reason;
							return reason ? line(reason, 140) : undefined;
						})(),
						events: (task.events ?? [])
							.slice(-24)
							.reverse()
							.map((ev) => ({
								at: ev.at,
								kind: ev.kind,
								detail: line(ev.detail, 140),
							})),
						canPause: Boolean(view.canPause),
						canResume: Boolean(view.canResume),
						canVerify: Boolean(view.canVerify),
						canStop: Boolean(view.canStop),
					}
				: null,
		cognitive: task?.cognitive
			? {
					thinkingMode: task.cognitive.thinkingMode,
					phase: task.cognitive.phase,
					complexity: task.cognitive.complexity.level,
					reason: line(task.cognitive.complexity.reason, 180),
					nextAction: line(task.cognitive.nextAction, 180),
					assumptions: task.cognitive.assumptions.slice(-10).map((a) => ({
						id: a.id,
						description: line(a.description, 140),
						status: a.status,
					})),
					hypotheses: task.cognitive.hypotheses.map((h) => ({
						id: h.id,
						status: h.status,
						confidence: h.confidence,
						claim: line(h.claim, 140),
						evidence: h.evidence.slice(0, 6).map((e) => line(e, 140)),
						contradictingEvidence: (h.contradictingEvidence ?? [])
							.slice(0, 6)
							.map((e) => line(e, 140)),
						rejectionReason: h.rejectionReason
							? line(h.rejectionReason, 140)
							: undefined,
						nextAction: h.nextAction ? line(h.nextAction, 140) : undefined,
					})),
					decisions: task.cognitive.decisions.slice(-12).map((d) => ({
						id: d.id,
						choice: line(d.choice, 140),
						rationale: line(d.rationale, 200),
						alternatives: d.alternatives.slice(0, 4).map((a) => line(a, 100)),
						consequences: d.consequences.slice(0, 4).map((c) => line(c, 100)),
						evidence: (d.evidence ?? []).slice(0, 6).map((e) => line(e, 120)),
						confidence: d.confidence ?? 0.75,
						status: d.status ?? "active",
						supersededBy: d.supersededBy,
					})),
					openQuestions: task.cognitive.openQuestions
						.slice(-6)
						.map((q) => line(q, 140)),
					risks: task.cognitive.risks.slice(-6).map((rk) => line(rk, 140)),
				}
			: null,
		delegations: (task?.delegations ?? []).slice(-10).map((d) => ({
			id: d.task.id,
			role: d.task.role,
			status: d.status,
			goal: line(d.task.objective, 120),
			scope: d.task.scope.slice(0, 4).map((sc) => line(sc, 80)),
			summary: d.result?.summary ? line(d.result.summary, 160) : undefined,
			confidence: d.result?.confidence,
			evidenceQuality: d.result
				? (d.result.evidenceQuality ?? assessEvidenceQuality(d.result))
				: undefined,
			findings: (d.result?.findings ?? []).slice(0, 6).map((f) => line(f, 140)),
			evidence: (d.result?.evidence ?? []).slice(0, 6).map((e) => line(e, 120)),
			risks: (d.result?.risks ?? []).slice(0, 5).map((rk) => line(rk, 140)),
			recommendations: (d.result?.recommendations ?? [])
				.slice(0, 5)
				.map((rec) => line(rec, 140)),
			unresolvedQuestions: (d.result?.unresolvedQuestions ?? [])
				.slice(0, 4)
				.map((q) => line(q, 140)),
			conflictResolved: d.conflictResolved,
		})),
		conflicts: conflicts.slice(0, 6).map((c) => ({
			taskIds: c.taskIds,
			roles: c.roles,
			topic: line(c.topic, 80),
			reason: line(c.reason, 160),
			evidenceA: c.evidenceA.slice(0, 3).map((e) => line(e, 100)),
			evidenceB: c.evidenceB.slice(0, 3).map((e) => line(e, 100)),
			severity: c.severity,
			resolved: c.resolved,
		})),
		diagnostics: diags.slice(0, 6).map((d) => ({
			kind: d.kind,
			severity: d.severity,
			message: line(d.message, 140),
			why: line(d.why, 160),
			recommendation: line(d.recommendation, 160),
		})),
		specialists: {
			auto,
			items: capability.options.map((name) => ({
				name,
				state: activeSet.has(name)
					? "active"
					: disabledSet.has(name)
						? "disabled"
						: "ready",
				uses: manifest[name].uses,
			})),
			recent: (s?.router.history ?? [])
				.slice(-6)
				.reverse()
				.map((h) => ({ name: h.name, reason: h.reason })),
		},
		brain: {
			total: brainSnap.total,
			limit: brainSnap.limit,
			byCategory: brainSnap.byCategory,
			byStatus: brainSnap.byStatus,
			pruneCount: brainSnap.pruneCount,
			recent: brainSnap.recent.map(toMemoryView),
		},
		telemetry: {
			steps: u?.steps ?? 0,
			input: u?.input ?? 0,
			output: u?.output ?? 0,
			read: u?.read ?? 0,
			write: u?.write ?? 0,
			cost: u?.priced ? u.cost : undefined,
			priced: u?.priced ?? 0,
			rolling: u ? rolling(u) : undefined,
			cacheLow: u ? cacheWarning(u, r.settings.cacheWarningPercent) : false,
			sparkline: task ? (buildSparkline(task) ?? []) : [],
			budget: u ? budgetLabel(u, r.settings) || undefined : undefined,
			continuations: task?.cycles ?? 0,
			delegationCount: task?.delegations.length ?? 0,
			verifiedCount,
			staleCount,
			durationMs: task ? Math.max(0, Date.now() - task.created) : undefined,
			sessionCalls,
			failures: m?.failures ?? 0,
			loops: m?.loops ?? 0,
			repeatedReads: m?.repeatedReads ?? 0,
			repeatedSearches: m?.repeatedSearches ?? 0,
			topTools,
		},
		history: allTasks
			.toSorted((a, b) => b.updated - a.updated)
			.slice(0, 8)
			.map((t) => {
				const v = taskView(t, r.settings.maxCycles);
				return {
					id: t.id,
					label: v.label,
					tone: v.tone,
					objective: line(t.objective, 88),
					mode: v.mode,
					done: v.done,
					steps: v.steps,
					verified: v.verified,
					criteria: v.criteria,
					currentSession: t.session === id,
					resumable: !terminal(t) && (Boolean(t.waiting) || t.session !== id),
				};
			}),
	};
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
		...t.criteria.map((c, i) => {
			const ev = t.evidence.find((e) => e.criterion === i);
			const icon =
				ev && (ev.status ?? "verified") === "verified"
					? "✓"
					: ev?.status === "stale"
						? "▲"
						: "○";
			return `${icon}  ${i}  ${c === t.objective ? "Verify the objective" : line(c)}`;
		}),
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
	"  /ocpt start [--template bugfix|feature|refactor|audit|migration] <objective>",
	"  /ocpt start @SPEC.md       Or @issue://owner/repo/42",
	"  /ocpt capture              Last user text only",
	"  /ocpt spec [index|check]   Read or compare scope",
	"  /ocpt amend <replacement>  Replace paused scope",
	"  /ocpt export [id] [@file]  Markdown handoff / PR report",
	"  /ocpt usage                Objective cost and cache trend",
	"  /ocpt status               Plan, checks and blockers",
	"  /ocpt history [archive N]  Recent tasks or archive old closed tasks",
	"  /ocpt cache                Session token usage",
	"",
	"Control the run",
	"  pause · resume [task-id] · stop",
	"  mode deep|balanced|maximum",
	"  resolve <idA> <idB> <why>  Resolve specialist conflict",
	"  schedule <ISO time>        Maximum mode only",
	"",
	"Verify the result",
	"  verify                     Check remaining criteria",
	"  attest <index> <evidence>  Record a manual check",
	"",
	"Cognitive & memory",
	"  think [auto|on|off]        Inspect or set thinking mode",
	"  memory [add|search|show|verify|resolve|forget|prune|export|import]",
	"",
	"Specialists",
	"  capabilities · enable <name> · disable <name>",
	"  auto on|off                Route by intent",
	"",
	"Prefix each command with /ocpt.",
].join("\n");
