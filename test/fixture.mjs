import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { install } from "../dist/index.js";
import { Store } from "../dist/store.js";
import { command } from "../dist/commands.js";

export async function workspace(t) {
	const dir = await mkdtemp(join(tmpdir(), "ocpt-test-"));
	t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
	return new Store(dir, "workspace", dir);
}
export async function fixture(t, options = {}, existing) {
	const store = existing ?? (await workspace(t)),
		hooks = {},
		tools = [],
		commands = [],
		sent = [],
		notices = [],
		changes = [],
		rpc = {},
		jobs = [],
		events = [];
	let deliver;
	const host = {
		options,
		location: { directory: "project" },
		rpc: {
			register: async (_, handlers) => {
				Object.assign(rpc, handlers);
				return {
					events: {
						emit: async (name, p) =>
							(name === "notice" ? notices : changes).push(p),
					},
				};
			},
		},
		permission: { assert: async () => {}, list: async () => [] },
		model: {
			list: async () => ({
				data: [
					{ id: "plain", providerID: "local", capabilities: { tools: false } },
				],
			}),
		},
		session: {
			get: async () => ({ time: {} }),
			hook: async (name, fn) => {
				hooks[name] = fn;
			},
			synthetic: async (payload) => {
				sent.push(payload);
			},
		},
		tool: {
			transform: async (fn) => fn({ add: (tool) => tools.push(tool) }),
			hook: async (name, fn) => {
				hooks[name] = fn;
			},
		},
		command: {
			transform: async (fn) => fn({ add: (command) => commands.push(command) }),
		},
		event: {
			subscribe: ({ signal }) => ({
				async *[Symbol.asyncIterator]() {
					while (!signal.aborted) {
						if (!events.length)
							await new Promise((resolve) => {
								deliver = resolve;
								signal.onabort = () => resolve();
							});
						if (events.length) yield events.shift();
					}
				},
			}),
		},
		experimental: {
			automation: {
				create: async (x) => {
					jobs.push(x);
					return { id: "job_1" };
				},
				delete: async () => {
					jobs.pop();
				},
			},
		},
	};
	const { runtime: r, close } = await install(host, store);
	t.after(close);
	const cmd = (line, id = "s") => command(r, id, line);
	const call = (value, id = "s") =>
		tools[0].execute(value, {
			sessionID: id,
			id: "call",
			messageID: "msg_1",
			agent: "build",
			signal: new AbortController().signal,
		});
	async function context(extra = {}) {
		const e = {
			sessionID: "s",
			system: [],
			messages: [],
			model: { id: "first", providerID: "host" },
			tools: { ocpt: { input: {} } },
			...extra,
		};
		await hooks.context(e);
		return e;
	}
	return {
		host,
		cmd,
		call,
		context,
		r,
		store,
		close,
		sent,
		notices,
		changes,
		rpc,
		jobs,
		hooks,
		tools,
		commands,
		emit: (e) => {
			events.push(e);
			deliver?.();
		},
		idle: (background = []) =>
			hooks["experimental.idle"]({ sessionID: "s", background }),
		task: () => r.session("s").task,
	};
}
