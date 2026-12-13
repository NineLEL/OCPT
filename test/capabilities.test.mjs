import test from "node:test";
import assert from "node:assert/strict";
import { Router, manifest, route } from "../dist/capabilities/registry.js";
import { capability, options } from "../dist/config.js";
import { discover, guidance } from "../dist/integrations.js";
import { Metrics } from "../dist/observe.js";
import { fixture } from "./fixture.mjs";

const inputs = {
	ArchGuard: [
		"Inspect architecture",
		{
			edges: [
				["ui", "db"],
				["db", "ui"],
				["ui", "api"],
			],
			forbidden: [["ui", "db"]],
			baseline: [["ui", "api"]],
			limit: 1,
			owners: { ui: "forms", api: "forms" },
		},
		(result) => {
			assert.deepEqual(result.cycles, [["ui", "db", "ui"]]);
			assert.equal(result.violations.length, 1);
			assert.equal(result.coupling[0].fanOut, 2);
			assert.equal(result.added.length, 2);
			assert.equal(result.sharedResponsibilities.length, 1);
		},
	],
	ReviewPilot: [
		"Review staged changes",
		{
			diff: "+++ b/a.ts\n@@ -1 +4,2 @@\n+rows.forEach(async x=>save(x))\n+if (x = value) save(x)",
			previous: ["a.ts:4:1", "old"],
		},
		(result) => {
			assert.equal(result.findings.length, 2);
			assert.equal(result.findings[0].line, 5);
			assert.equal(result.recheck[0].match, "still present");
			assert.match(result.recheck[1].match, /rerun/);
		},
	],
	TestMind: [
		"Improve test coverage",
		{
			changed: ["a", "b", "c"],
			suites: [
				{ path: "unit", covers: ["a"] },
				{ path: "impact", covers: ["a", "b"], runs: [true, false] },
			],
		},
		(result) => {
			assert.equal(result.targeted[0].path, "impact");
			assert.deepEqual(result.possiblyFlaky, ["impact"]);
			assert.equal(result.gaps.length, 1);
		},
	],
	DevFlow: [
		"Coordinate multiple branches",
		{
			status: " M src/a.ts\nUU src/b.ts",
			work: [
				{ owner: "a", files: ["a"] },
				{ owner: "b", files: ["a"], depends: ["a"] },
			],
		},
		(result) => {
			assert.equal(result.conflicts.length, 1);
			assert.equal(result.overlap.length, 1);
			assert.equal(result.blocked.length, 1);
			assert.equal(result.candidateGroups.src.length, 2);
		},
	],
	SupplyGuard: [
		"Audit dependencies",
		{
			packages: [
				{
					name: "legacy",
					version: "1.0.0",
					previous: "0.9.0",
					latest: "2.0.0",
					license: "MIT",
					deprecated: true,
					parents: ["root"],
				},
			],
		},
		(result) => {
			assert.equal(result[0].notes.length, 3);
			assert.equal(result[0].license, "MIT");
			assert.deepEqual(result[0].via, ["root"]);
		},
	],
	AgentScope: [
		"Investigate inefficient agent behavior",
		{},
		(result) => {
			assert.equal(result.threeIdenticalCalls, 1);
			assert.equal(result.repeatedInputs, 2);
			assert.equal(result.usage, "unavailable");
			assert.equal(result.toolErrors, 3);
		},
	],
};
for (const name of capability.options)
	test(`${name} loads alone, routes once, analyzes supplied evidence and expires`, async () => {
		const r = new Router(options.parse({}));
		const [intent, data, check] = inputs[name];
		assert.equal(r.active.size, 0);
		await Promise.all([r.infer(intent), r.infer(intent)]);
		assert.deepEqual([...r.active.keys()], [name]);
		assert.equal(r.history.length, 1);
		const m = new Metrics();
		for (let i = 0; i < 3; i++)
			m.observe({ tool: "read", status: "error", input: { path: "a" } });
		check(r.active.get(name).analyze(data, m));
		r.expire();
		assert.equal(r.active.size, 0);
	});
test("ordinary requests do not load modules, mention routing is conservative", async (t) => {
	for (const module of Object.values(manifest))
		t.mock.method(module, "load", () => {
			throw Error("unexpected load");
		});
	const f = await fixture(t);
	for (const text of [
		"Fix a simple bug",
		"What is a code review?",
		"When do we audit dependencies?",
		"Talk about architecture",
		"How do tests work?",
		"Add a dependency",
	]) {
		assert.equal(route(text), undefined);
		await f.hooks.prompt({ sessionID: "s", prompt: { text } });
		await f.context();
	}
	for (const module of Object.values(manifest))
		assert.equal(module.load.mock.callCount(), 0);
});
test("manual override, session isolation, preferences and explicit disable", async (t) => {
	const f = await fixture(t, {
		enabled: ["TestMind"],
		disabled: ["ReviewPilot"],
	});
	await f.context();
	assert.deepEqual([...f.r.session("s").router.active.keys()], ["TestMind"]);
	await f.cmd("auto off");
	await f.cmd("enable reviewpilot");
	await f.cmd("enable ReviewPilot");
	assert.equal(f.r.session("s").router.history.length, 2);
	await f.idle();
	assert.equal(f.r.session("other").router.active.size, 0);
	await f.cmd("disable reviewpilot");
	await f.cmd("auto on");
	await f.hooks.prompt({ sessionID: "s", prompt: { text: "Review changes" } });
	assert.equal(f.r.session("s").router.active.has("ReviewPilot"), false);
});
test("failed dynamic import leaves usable core and can be retried", async (t) => {
	const f = await fixture(t);
	const load = t.mock.method(manifest.TestMind, "load", async () => {
		throw Error("module missing");
	});
	await f.hooks.prompt({ sessionID: "s", prompt: { text: "run tests" } });
	assert.match(
		(await f.context()).messages.at(-1).content[0].text,
		/unavailable/,
	);
	load.mock.restore();
	await f.cmd("enable TestMind");
	assert.equal(f.r.session("s").router.active.size, 1);
});
test("dispatcher rejects dormant analysis and invokes activated module without edits", async (t) => {
	const f = await fixture(t),
		value = {
			action: "analyze",
			capability: "DevFlow",
			data: JSON.stringify(inputs.DevFlow[1]),
		};
	await assert.rejects(f.call(value));
	await f.cmd("enable DevFlow");
	inputs.DevFlow[2](JSON.parse((await f.call(value)).content));
	assert.equal(f.sent.length, 0);
});
const tool = (...fields) => ({
	input: {
		type: "object",
		properties: Object.fromEntries(fields.map((f) => [f, {}])),
	},
});
const tools = {
	aft_search: tool("query", "pattern"),
	aft_inspect: tool("scope"),
	aft_safety: tool("op"),
	shell: tool("command", "background"),
	bash_watch: tool("taskId"),
	ctx_search: tool("query"),
	ctx_expand: tool("tag"),
	ctx_memory: tool("action", "content"),
	ctx_note: tool("action", "content"),
	plannotator: tool("action", "target", "gate"),
	codegraph_codegraph_explore: tool("query", "projectPath"),
};
for (const [label, key, id] of [
	["AFT", "search", "aft_search"],
	["Magic Context", "memory", "ctx_search"],
	["Plannotator", "review", "plannotator"],
	["CodeGraph", "graph", "codegraph_codegraph_explore"],
]) {
	test(`${label} discovered from effective schema`, () => {
		assert.equal(discover(tools, true)[key].id, id);
	});
	test(`${label} absent or incompatible degrades`, () => {
		assert.equal(discover({}, true)[key], undefined);
		assert.equal(discover({ [id]: tool("unknown") }, true)[key], undefined);
	});
}
test("existing slots, review gate and graph preference appear only when relevant", () => {
	const router = new Router(options.parse({}));
	const text = guidance(tools, true, router, {});
	assert.match(text, /Structure first/);
	assert.match(text, /shell background \+ bash_watch/);
	assert.match(text, /Only if requested/);
	assert.match(text, /ctx_memory only/);
	assert.equal(discover(tools, false).graph, undefined);
	assert.match(guidance({ grep: tool("pattern") }, false, router, {}), /grep/);
	assert.equal(guidance({}, false, router, {}), "");
});
test("no idle polling timers during registration or dormant context assembly", async (t) => {
	const clock = t.mock.method(globalThis, "setInterval");
	const f = await fixture(t);
	await f.context();
	await f.idle();
	assert.equal(clock.mock.callCount(), 0);
	assert.equal(f.sent.length, 0);
});
