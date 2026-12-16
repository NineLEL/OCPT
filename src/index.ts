import * as Plugin from "@opencode/plugin/promise/plugin";
import { memoryCategory, memoryStatus } from "./brain.js";
import { command } from "./commands.js";
import { formatTaskReport } from "./export.js";
import { channel } from "./rpc.js";
import { inspectSession, line, sidebar, toMemoryView } from "./presentation.js";
import { current } from "./store.js";
import { z } from "zod";
import { Runtime, SafeDispatchError, tail } from "./runtime.js";
import { IntakeError } from "./intake.js";
import { running } from "./state.js";
import type { Store } from "./store.js";

const commandTitles: Record<string, string> = {
	status: "Task overview",
	cache: "Session cache",
	usage: "AgentScope · usage",
	spec: "Specification",
	history: "Recent tasks",
	capabilities: "Capabilities",
	think: "Cognitive state",
	memory: "Project Brain",
	resolve: "Conflict resolution",
	export: "Task handoff report",
	help: "Command guide",
	"": "Command guide",
};

const SAFE_ERROR_PREFIXES = [
	"Duplicate milestone label",
	"Use earlier dependency indices",
	"Replan limit reached",
	"Invalid or blocked milestone",
	"Resolve pending work before verifying",
	"Need an outstanding criterion and a fresh successful check",
	"Provide observed proof and concise result",
	"No interrupted action to reconcile",
	"Supply the revised plan with the strategy",
	"Condense milestones to 3600 characters",
	"No open task",
	"No running task",
	"No active task",
	"Verified memory requires direct evidence",
	"Resolve disputed memory before verifying",
	"Memory not found",
	"Referenced file missing",
	"Concurrent delegation limit",
	"Worker limit",
	"Overlapping write scope",
	"Delegation task not found",
	"Retry limit",
	"Delegation is disabled",
];

function formatToolError(cause: unknown): string {
	if (cause instanceof SafeDispatchError) {
		return `OCPT rejected request: ${cause.message}`;
	}
	if (cause instanceof Error) {
		const msg = cause.message.trim();
		if (SAFE_ERROR_PREFIXES.some((prefix) => msg.startsWith(prefix))) {
			return `OCPT rejected request: ${msg.slice(0, 180)}`;
		}
	}
	return "OCPT rejected request: check data schema, session, dependencies, proof IDs and task state. Never include secrets.";
}

async function runUserCommand(r: Runtime, sessionID: string, raw: string) {
	const op = raw.trim().split(/\s+/)[0] ?? "";
	let text: string,
		error = false;
	try {
		text = await command(r, sessionID, raw);
	} catch (cause) {
		error = true;
		const issue = cause instanceof z.ZodError ? cause.issues[0] : undefined;
		if (cause instanceof IntakeError) text = cause.message;
		else if ((op === "start" || op === "amend") && cause instanceof SyntaxError)
			text = "Invalid task JSON. Use /ocpt start <objective> or a JSON object.";
		else if (issue?.code === "too_big" && issue.path[0] === "objective")
			text = `Objective exceeds ${issue.maximum} characters. Shorten it or move details into the description.`;
		else if (issue && ["start", "capture", "amend"].includes(op))
			text =
				"Check the scope. Limit each criterion and constraint to 600 characters and remove credentials.";
		else if (["start", "amend", "capture", "spec"].includes(op))
			text =
				"Could not import scope. Check the source, permissions and extracted field sizes.";
		else if (op === "resume")
			text =
				"Check /ocpt history for the task ID. Pause an active or scheduled task before transferring it.";
		else if (op === "enable" || op === "disable")
			text = "Choose an available name from /ocpt capabilities.";
		else
			text =
				"Request declined. Check /ocpt status and permissions, or use /ocpt help for syntax.";
	}
	r.changed(sessionID);
	return {
		ok: !error,
		error,
		text,
		title: error
			? "Action needed"
			: Object.hasOwn(commandTitles, op)
				? (commandTitles[op] ?? "")
				: "",
	};
}

export async function install(ctx: Plugin.Context, store?: Store) {
	const r = new Runtime(ctx, store),
		abort = new AbortController();
	// Sidebar & inspect reads must never recover, resume or otherwise mutate a task.
	const channelRegistration = await ctx.rpc.register(channel, {
		sidebar: async ({ sessionID }) => {
			const task = r.sessions.get(sessionID)?.task;
			if (task) return sidebar(r, sessionID, task);
			const { tasks } = await r.store.load();
			return sidebar(
				r,
				sessionID,
				current(tasks, sessionID) ??
					tasks.findLast((t) => t.session === sessionID),
			);
		},
		inspect: async ({ sessionID }) => {
			const { tasks } = await r.store.load();
			const task =
				r.sessions.get(sessionID)?.task ??
				current(tasks, sessionID) ??
				tasks.findLast((t) => t.session === sessionID);
			return inspectSession(r, sessionID, task, tasks);
		},
		action: async ({ sessionID, command: raw }) => {
			const res = await runUserCommand(r, sessionID, raw);
			return { ok: res.ok, title: res.title, text: res.text };
		},
		brainSearch: async ({ query, category, status, limit }) => {
			const catParsed =
				category && category !== "all"
					? memoryCategory.safeParse(category)
					: undefined;
			const statusParsed =
				status && status !== "all" ? memoryStatus.safeParse(status) : undefined;
			const all = await r.brain.list().catch(() => []);
			const q = query.trim();
			if (!q) {
				const filtered = all
					.filter(
						(m) =>
							(!catParsed?.success || m.category === catParsed.data) &&
							(!statusParsed?.success || m.status === statusParsed.data),
					)
					.toSorted(
						(a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
					);
				return {
					total: filtered.length,
					results: filtered.slice(0, limit).map(toMemoryView),
				};
			}
			const hits = await r.brain
				.search(q, {
					limit: Math.min(limit, 20),
					category: catParsed?.success ? catParsed.data : undefined,
					status: statusParsed?.success ? statusParsed.data : undefined,
					includeRejected: true,
					includeStale: true,
					includeDisputed: true,
					trackAccess: false,
				})
				.catch(() => []);
			return {
				total: hits.length,
				results: hits.map((h) => toMemoryView(h.memory)),
			};
		},
		inspectTask: async ({ taskId }) => {
			const { tasks } = await r.store.load();
			let found = tasks.find((t) => t.id === taskId || t.id.startsWith(taskId));
			if (!found) {
				const archived = await r.store.loadArchive().catch(() => []);
				found = archived.find(
					(t) => t.id === taskId || t.id.startsWith(taskId),
				);
			}
			if (!found) {
				return { found: false, title: "Task not found", report: "" };
			}
			return {
				found: true,
				title: line(found.objective, 72),
				report: formatTaskReport(found, r.settings),
			};
		},
	});
	const previous = new WeakMap<object, string>();
	r.changed = (id) => {
		const s = r.sessions.get(id);
		if (!s || r.closed) return;
		const view = sidebar(r, id, s.task);
		const key = JSON.stringify(view);
		const last = previous.get(s);
		if (key === last) return;
		previous.set(s, key);
		if (!last && !view.task && !view.active.length) return;
		// Event streams are shared across locations. Send no task text here.
		void channelRegistration.events
			.emit("changed", { sessionID: id })
			.catch(() => previous.delete(s));
	};
	r.notice = (sessionID, text) =>
		channelRegistration.events.emit("notice", { sessionID, text });
	await ctx.command.transform((editor) =>
		editor.add({
			name: "ocpt",
			description: "Track an objective, review progress and manage specialists",
			async execute({ sessionID, prompt }) {
				const res = await runUserCommand(r, sessionID, prompt.text);
				await channelRegistration.events.emit("notice", {
					sessionID,
					text: res.text,
					error: res.error,
					title: res.title,
				});
			},
		}),
	);
	await ctx.tool.transform((editor) =>
		editor.add({
			name: "ocpt",
			description:
				"OCPT only: status retrieves the active objective, cognitive context, receipts and specialist instructions. update, analyze, memory or delegate takes data as a JSON string.",
			options: { codemode: false },
			input: {
				type: "object",
				properties: {
					action: {
						type: "string",
						enum: ["status", "update", "analyze", "memory", "delegate"],
					},
					capability: { type: "string" },
					data: { type: "string" },
				},
				required: ["action"],
				additionalProperties: false,
			},
			async execute(value, context) {
				context.signal.throwIfAborted();
				await ctx.permission.assert({
					sessionID: context.sessionID,
					agent: context.agent,
					source: {
						type: "tool",
						messageID: context.messageID,
						id: context.id,
					},
					action: "ocpt",
					resources: [String((value as { action?: unknown }).action)],
				});
				context.signal.throwIfAborted();
				try {
					return {
						content: JSON.stringify(
							await r.dispatch(context.sessionID, value, context.id),
						).slice(0, 24000),
					};
				} catch (cause) {
					throw Error(formatToolError(cause));
				}
			},
		}),
	);
	await ctx.session.hook("prompt", async (e) => {
		try {
			await r.prompt(e.sessionID, e.prompt.text);
		} catch {
			r.unavailable(e.sessionID);
		}
	});
	await ctx.session.hook("context", async (e) => {
		try {
			await r.context(e);
		} catch {
			r.unavailable(e.sessionID);
			tail(
				e,
				"OCPT state unavailable. Do not retry previous work. Report storage error and wait for user instructions.",
			);
		}
	});
	try {
		await ctx.session.hook("experimental.idle", (e) => r.idle(e));
	} catch {
		r.idleSupported = false;
	}
	await ctx.tool.hook("execute.before", (e) => r.before(e));
	await ctx.tool.hook("execute.after", (e) => r.after(e));
	const stream = ctx.event.subscribe({
		signal: abort.signal,
		types: [
			"session.execution.failed",
			"session.execution.interrupted",
			"session.deleted",
			"session.archived",
			"session.moved",
			"permission.replied",
			"session.usage.updated",
			"session.step.ended",
			"session.step.failed",
		],
	});
	void (async () => {
		for await (const e of stream) {
			if (
				e.location &&
				(e.location.directory !== ctx.location.directory ||
					e.location.workspaceID !== ctx.location.workspaceID)
			)
				continue;
			const id = e.data.sessionID,
				s = r.sessions.get(id);
			if (!s) continue;
			if (e.type === "session.step.ended" || e.type === "session.step.failed") {
				const { tokens, cost } = e.data;
				if (tokens && s.task && e.created >= s.task.since)
					r.measure(id, e.durable.seq, {
						input: tokens.input,
						output: tokens.output,
						read: tokens.cache.read,
						write: tokens.cache.write,
						cost: cost ?? null,
					});
				continue;
			}
			if (e.type === "session.usage.updated") {
				s.metrics.usage = {
					input: e.data.tokens.input,
					output: e.data.tokens.output,
					cache: e.data.tokens.cache,
					cost: e.data.cost,
				};
				continue;
			}
			if (e.type === "permission.replied" && e.data.reply !== "reject")
				continue;
			await r
				.interrupt(
					id,
					e.type === "permission.replied" ? "Permission denied" : e.type,
				)
				.catch(() => s.interrupt());
			if (
				["session.deleted", "session.archived", "session.moved"].includes(
					e.type,
				)
			)
				r.sessions.delete(id);
		}
	})().catch(() => {
		if (!abort.signal.aborted) {
			for (const [id, s] of r.sessions)
				if (s.task && running(s.task))
					void r.interrupt(id, "Host events interrupted").catch(() => {});
		}
	});
	return {
		runtime: r,
		close() {
			r.closed = true;
			abort.abort();
			r.sessions.clear();
		},
	};
}
export default Plugin.define({
	id: "ocpt-universal",
	async setup(ctx) {
		return (await install(ctx)).close;
	},
});
