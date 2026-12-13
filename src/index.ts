import * as Plugin from "@opencode/plugin/promise/plugin";
import { command } from "./commands.js";
import { channel } from "./rpc.js";
import { Runtime, tail } from "./runtime.js";
import { running } from "./state.js";
import type { Store } from "./store.js";

export async function install(ctx: Plugin.Context, store?: Store) {
	const r = new Runtime(ctx, store),
		abort = new AbortController();
	const channelRegistration = await ctx.rpc.register(channel, {});
	r.notice = (sessionID, text) =>
		channelRegistration.events.emit("notice", { sessionID, text });
	await ctx.command.transform((editor) =>
		editor.add({
			name: "ocpt",
			description: "Persistent objectives and optional specialists",
			async execute({ sessionID, prompt }) {
				const message = await command(r, sessionID, prompt.text).catch(
					() =>
						"OCPT request declined. Check input, task status, permissions and storage. Use /ocpt for syntax.",
				);
				await r.notice(sessionID, message);
			},
		}),
	);
	await ctx.tool.transform((editor) =>
		editor.add({
			name: "ocpt",
			description:
				"OCPT only: status retrieves the active objective, receipts and specialist instructions. update or analyze takes data as a JSON string.",
			options: { codemode: false },
			input: {
				type: "object",
				properties: {
					action: { type: "string", enum: ["status", "update", "analyze"] },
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
				} catch {
					throw Error(
						"OCPT rejected request: check data schema, session, dependencies, proof IDs and task state. Never include secrets.",
					);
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
