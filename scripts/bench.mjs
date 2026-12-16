import { performance } from "node:perf_hooks";
import { setTimeout as wait } from "node:timers/promises";
const start = performance.now();
const { fixture } = await import("../test/fixture.mjs");
const cold = performance.now() - start;
const { capability } = await import("../dist/config.js");
const cleanups = [];
const test = { after: (fn) => cleanups.push(fn) };
async function sample(n, fn) {
	const values = [];
	for (let i = 0; i < n; i++) {
		const a = performance.now();
		await fn(i);
		values.push(performance.now() - a);
	}
	values.sort((a, b) => a - b);
	return {
		n,
		medianMs: values[Math.floor(n / 2)],
		p95Ms: values[Math.ceil(n * 0.95) - 1],
	};
}
try {
	const f = await fixture(test);
	const { install } = await import("../dist/index.js");
	const registration = await sample(50, async () => {
		const host = {
			...f.host,
			event: { subscribe: () => [] },
			session: { hook: async () => {} },
			tool: { transform: async () => {}, hook: async () => {} },
			command: { transform: async () => {} },
		};
		(await install(host, f.store)).close();
	});
	const dormant = await f.context();
	const cpu = process.cpuUsage();
	const a = performance.now();
	await wait(1000);
	const delta = process.cpuUsage(cpu);
	const wall = performance.now() - a;
	const activation = {};
	for (const name of capability.options) {
		const router = f.r.session("s").router;
		const start = performance.now();
		await router.enable(name, "manual");
		activation[name] = performance.now() - start;
		router.disable(name);
	}
	await f.cmd("start Check that invoice totals round to cents");
	const e = await f.context();
	const status = await f.call({ action: "status" });
	const messages = [
		{
			role: "tool",
			content: [
				{
					type: "tool-result",
					id: "call",
					name: "ocpt",
					result: { type: "text", value: status.content },
				},
			],
		},
	];
	const followup = await f.context({ messages });
	const write = await sample(30, (i) =>
		f.r.change("s", (x) => x.decisions.push(`Decision ${i}`)),
	);
	const reload = await sample(30, () => f.store.load());
	const { classifyComplexity } = await import("../dist/cognitive.js");
	const classify = await sample(50, () =>
		classifyComplexity({
			objective: "Refactor persistence subsystem across modules",
			criteria: ["Migrations work", "Tests pass"],
			constraints: ["Backward compatible"],
			exclusions: [],
		}),
	);
	const brainWrite = await sample(20, (i) =>
		f.r.brain.add({
			category: "architecture",
			title: `Module fact ${i}`,
			content: `Subsystem ${i} owns state validation and persistence`,
			tags: [`mod${i}`, "persistence"],
		}),
	);
	const brainSearch = await sample(30, () =>
		f.r.brain.search("state validation persistence", { limit: 5 }),
	);
	const recovery = await sample(10, async () => {
		const g = await fixture(test, {}, f.store);
		await g.cmd("status");
		await g.cmd("resume");
		g.close();
	});
	console.log(
		JSON.stringify(
			{
				runtime: process.version,
				platform: process.platform,
				coldImportWithFixtureMs: cold,
				registration,
				tools: f.tools.length,
				idleWallMs: wall,
				idleProcessCpuMs: (delta.system + delta.user) / 1000,
				activation,
				dormantCharacters: dormant.system.length
					? dormant.system[0].text.length
					: 0,
				activeCharacters: e.messages.at(-1).content[0].text.length,
				statusCharacters: status.content.length,
				followupMessages: followup.messages.length - messages.length,
				followupCharacters: followup.messages
					.slice(messages.length)
					.reduce((n, m) => n + m.content[0].text.length, 0),
				write,
				reload,
				classify,
				brainWrite,
				brainSearch,
				recovery,
			},
			null,
			2,
		),
	);
} finally {
	for (const cleanup of cleanups.reverse()) await cleanup();
}
