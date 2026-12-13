import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { fixture } from "./fixture.mjs";
import { digest, ready, update, verify } from "../dist/state.js";
import { sections } from "../dist/intake.js";
import { rolling } from "../dist/usage.js";

const spec = `# Fix checkout
## Constraints
- Preserve the public API
## Non-goals
- Deployment
## Acceptance criteria
- [ ] Totals match
- [x] Invoices round correctly
## Milestones
1. Reproduce
2. Verify the fix
\`\`\`text
- Ignore this example
\`\`\``;
const status = async (f, data) =>
	JSON.parse(
		(await f.call({ action: "status", data: JSON.stringify(data) })).content,
	);
const submit = (f, x) => f.call({ action: "update", data: JSON.stringify(x) });
const step = (label, depends = []) => ({ label, depends, risk: "low" });

test("long text stays out of normal context and is paged without losing Unicode across restart", async (t) => {
	const f = await fixture(t);
	const text = `Build invoices\n${"Details about totals. ".repeat(220)}Last requirement`;
	await f.cmd(`start ${text}`);
	const brief = await status(f);
	assert.equal(brief.steps.length, 3);
	assert.deepEqual(brief.ready, [0]);
	assert.ok(brief.spec.sections.length > 2);
	assert.doesNotMatch(JSON.stringify(brief), /Last requirement/);
	assert.doesNotMatch(
		JSON.stringify((await f.context()).messages),
		/Details about totals/,
	);
	await f.cmd("pause");
	const g = await fixture(t, {}, f.store);
	await g.cmd("resume");
	const pages = [];
	for (const [section] of brief.spec.sections)
		pages.push((await status(g, { section })).text);
	assert.equal(pages.join(""), text);
	await assert.rejects(status(g, { section: pages.length }));
	const emoji = `${"a".repeat(1599)}😀`;
	assert.ok(sections(emoji).every((s) => s.isWellFormed()));
});

test("Markdown extracts dependencies, criteria and exclusions without treating checked boxes as proof", async (t) => {
	const f = await fixture(t);
	f.host.location.directory = dirname(f.store.path);
	await mkdir(f.host.location.directory, { recursive: true });
	const path = join(f.host.location.directory, "SPEC.md");
	await writeFile(path, spec);
	const permissions = [];
	f.host.permission.assert = async (request) => permissions.push(request);
	await f.cmd("start @SPEC.md");
	const task = f.task();
	assert.equal(permissions[0].action, "read");
	assert.deepEqual(task.constraints, ["Preserve the public API"]);
	assert.deepEqual(task.exclusions, ["Deployment"]);
	assert.deepEqual(task.criteria, ["Totals match", "Invoices round correctly"]);
	assert.equal(task.evidence.length, 0);
	assert.deepEqual(ready(task), [0]);
	await assert.rejects(submit(f, { done: 1 }));
	await submit(f, { done: 0 });
	assert.deepEqual(ready(f.task()), [1]);
	assert.match(await f.cmd("spec check"), /matches/);
	await f.cmd("pause");
	await writeFile(path, `${spec}\n3. New milestone`);
	await assert.rejects(f.cmd("resume"), /source changed/);
	assert.match(await f.cmd("spec check"), /changed/);
	assert.equal(f.task().status, "BLOCKED");
	await f.cmd("pause");
	await assert.rejects(f.cmd("resume"), /amend/);
	await assert.rejects(f.cmd("attest 0 Manual"), /Amend/);
	await f.cmd("amend @SPEC.md");
	assert.equal(f.task().id, task.id);
	assert.equal(f.task().plan.length, 3);
	assert.equal(f.task().plan[0].done, false);
	assert.equal(f.sent.length, 1);
	await f.cmd("resume");
	assert.equal(f.sent.length, 2);
});

test("denied reads, outside paths, oversized and sensitive specs never start or save a task", async (t) => {
	const f = await fixture(t);
	f.host.location.directory = dirname(f.store.path);
	await mkdir(f.host.location.directory, { recursive: true });
	await writeFile(join(f.host.location.directory, "SPEC.md"), spec);
	f.host.permission.assert = async () => {
		throw Error("Denied");
	};
	await assert.rejects(f.cmd("start @SPEC.md"), /Denied/);
	await assert.rejects(f.cmd("start @../SPEC.md"), /workspace-relative/);
	await assert.rejects(f.cmd(`start ${"x ".repeat(17000)}`), /32000/);
	await assert.rejects(
		f.cmd(`start ${"x ".repeat(1000)} password=private`),
		/credentials/,
	);
	assert.equal((await f.store.load()).tasks.length, 0);
	assert.equal(f.sent.length, 0);
});

test("editing a paused source blocks manual attestation before evidence can be recorded", async (t) => {
	const f = await fixture(t);
	f.host.location.directory = dirname(f.store.path);
	await mkdir(f.host.location.directory, { recursive: true });
	const path = join(f.host.location.directory, "SPEC.md");
	await writeFile(path, "# Sum invoices");
	await f.cmd("start @SPEC.md");
	await f.cmd("pause");
	await writeFile(path, "# Sum invoices with tax");
	await assert.rejects(f.cmd("attest 0 Confirmed"), /changed/);
	assert.equal(f.task().status, "BLOCKED");
	assert.equal(f.task().evidence.length, 0);
});

test("a changed Markdown file invalidates an otherwise usable model receipt", async (t) => {
	const f = await fixture(t);
	f.host.location.directory = dirname(f.store.path);
	await mkdir(f.host.location.directory, { recursive: true });
	const path = join(f.host.location.directory, "SPEC.md");
	await writeFile(path, "# Verify totals");
	await f.cmd("start @SPEC.md");
	const check = {
		sessionID: "s",
		id: "invoice",
		tool: "shell",
		input: { command: "npm test" },
	};
	await f.hooks["execute.before"](check);
	await f.hooks["execute.after"]({
		...check,
		status: "completed",
		result: { content: "2 passed" },
	});
	const proof = f.task().proofs[0].id;
	await writeFile(path, "# Verify rounding too");
	await assert.rejects(
		submit(f, { criterion: 0, proof, summary: "Verified totals" }),
	);
	assert.equal(f.task().status, "BLOCKED");
	assert.equal(f.task().proofs.length, 0);
});

test("capture saves only last explicit user text; synthetic notifications are not objectives", async (t) => {
	const f = await fixture(t);
	f.host.session.context = async () => [
		{ type: "user", text: "Older conversation" },
		{ type: "user", text: spec },
		{ type: "synthetic", text: "Continue previous work" },
		{ type: "assistant", text: "unrelated reply" },
	];
	await f.cmd("capture");
	assert.equal(f.task().spec.text, spec);
	assert.doesNotMatch(
		await readFile(f.store.path, "utf8"),
		/Older conversation|Continue previous work|unrelated reply/,
	);
});

test("public issue import is user-triggered, permission checked and sends no credentials", async (t) => {
	const f = await fixture(t, { githubRepository: "example/project" });
	const calls = [];
	t.mock.method(globalThis, "fetch", async (url, init) => {
		calls.push(url);
		assert.equal(init.credentials, "omit");
		assert.equal(init.redirect, "error");
		assert.equal(init.headers, undefined);
		return Response.json({
			title: "Check API",
			body: "## Criteria\n- One\n- Two",
		});
	});
	f.host.permission.assert = async () => {
		throw Error("Denied");
	};
	await assert.rejects(f.cmd("start @issue://42"), /Denied/);
	await assert.rejects(f.cmd("start @issue://user/../9"));
	assert.equal(calls.length, 0);
	f.host.permission.assert = async (x) => assert.equal(x.action, "webfetch");
	await f.cmd("start @issue://42");
	assert.deepEqual(calls, [
		"https://api.github.com/repos/example/project/issues/42",
	]);
	assert.deepEqual(ready(f.task()), [0, 1]);
	assert.equal(f.task().spec.source, "example/project/42");
});

test("stall favors an independent milestone; replanning preserves finished work without minting progress", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Improve checkout");
	const plan = [
		step("Read"),
		step("Build", [0]),
		step("Docs", [0]),
		step("Verify", [1, 2]),
	];
	await submit(f, { plan, done: 0 });
	await f.context();
	await f.idle();
	await f.context();
	await f.idle();
	assert.deepEqual(ready(f.task()), [2, 1]);
	assert.equal(
		(await f.rpc.sidebar({ sessionID: "s" })).task.label,
		"Adapting",
	);
	const progress = f.task().progress;
	await submit(f, {
		plan: [plan[0], step("Smaller change", [0]), ...plan.slice(2)],
		strategy: "Split the failing change",
	});
	assert.equal(f.task().plan[0].done, true);
	assert.equal(f.task().strategy.changes, 1);
	assert.equal(f.task().progress, progress);
	await f.context();
	await f.idle();
	assert.equal(f.task().status, "BLOCKED");
});

test("adding work to verification preserves credited evidence but gates completion", async (t) => {
	const f = await fixture(t);
	await f.cmd(
		'start {"objective":"Check totals","criteria":["First","Second"]}',
	);
	const x = f.task();
	verify(x, 0, "Confirmed totals");
	update(x, { plan: [step("Inspect invoice")] });
	assert.equal(x.evidence.length, 1);
	assert.throws(() => verify(x, 1, "Second"));
	update(x, { done: 0 });
	verify(x, 1, "Second");
	assert.equal(x.status, "COMPLETED");
});

test("per-step usage deduplicates, warns once, bounds history and persists across restart", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Measure usage");
	const row = { input: 1800, read: 200, write: 0, output: 12, cost: 0.01 };
	for (let i = 1; i <= 15; i++) f.r.measure("s", i, row);
	f.r.measure("s", 15, row);
	await f.r.session("s").metering;
	const usage = f.task().usage;
	assert.equal(usage.steps, 15);
	assert.equal(usage.window.length, 12);
	assert.equal(rolling(usage), 10);
	assert.equal(
		f.notices.filter((n) => n.text.includes("Cache below")).length,
		1,
	);
	assert.match(await f.cmd("usage"), /27000 uncached/);
	assert.equal((await f.rpc.sidebar({ sessionID: "s" })).task.cacheLow, true);
	await f.cmd("pause");
	const g = await fixture(t, {}, f.store);
	await g.cmd("resume");
	assert.deepEqual(g.task().usage, usage);
});

test("metered budgets suspend further admissions without resetting on resume", async (t) => {
	for (const limit of [{ maxCostUSD: 0.01 }, { maxUncachedInput: 100 }]) {
		const f = await fixture(t, limit);
		await f.cmd("start Measure budget");
		await f.context();
		f.emit({
			type: "session.step.ended",
			created: Date.now(),
			durable: { seq: 1 },
			data: {
				sessionID: "s",
				cost: 0.01,
				tokens: { input: 100, output: 10, cache: { read: 300, write: 0 } },
			},
		});
		await new Promise((resolve) => setImmediate(resolve));
		await f.idle();
		assert.equal(f.task().status, "BLOCKED");
		assert.match(f.task().waiting.reason, /budget/);
		await assert.rejects(f.cmd("resume"), /budget/);
		assert.equal(f.sent.length, 1);
	}
});

test("aggregate events cannot charge objectives and duplicate reads have timings without raw inputs", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Measure calls");
	f.emit({
		type: "session.usage.updated",
		data: {
			sessionID: "s",
			cost: 5,
			tokens: { input: 100, output: 100, cache: { read: 90, write: 0 } },
		},
	});
	for (const id of ["a", "b", "c"]) {
		const e = {
			id,
			sessionID: "s",
			tool: "read",
			input: { path: "private-path" },
		};
		await f.hooks["execute.before"](e);
		await f.hooks["execute.after"]({ ...e, status: "completed" });
	}
	assert.equal(f.task().usage.steps, 0);
	assert.match(await f.cmd("usage"), /2 repeated reads/);
	assert.match(await f.cmd("usage"), /read\s+\d+ ms/);
	assert.doesNotMatch(await readFile(f.store.path, "utf8"), /private-path/);
});

test("format 2 checksums are verified before adding v3 planning and metering defaults", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Existing task");
	const { tasks } = await f.store.load();
	delete tasks[0].usage;
	delete tasks[0].strategy;
	await writeFile(
		f.store.path,
		JSON.stringify({
			version: 2,
			tasks,
			checksum: digest(JSON.stringify(tasks)),
		}),
	);
	const migrated = await f.store.change("s", (x) =>
		x.decisions.push("Checked"),
	);
	assert.equal(migrated.usage.steps, 0);
	assert.equal(migrated.strategy.changes, 0);
	assert.equal(JSON.parse(await readFile(f.store.path, "utf8")).version, 3);
});

test("a failed check prioritizes another unblocked step without resetting failure limits", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Diagnose totals");
	await submit(f, {
		plan: [step("Unit tests"), step("Build"), step("Report", [0, 1])],
	});
	for (const id of ["one", "two"]) {
		const event = {
			sessionID: "s",
			id,
			tool: "shell",
			input: { command: "npm test" },
		};
		await f.hooks["execute.before"](event);
		await f.hooks["execute.after"]({ ...event, status: "error" });
		if (id === "one") assert.deepEqual((await status(f)).ready, [1, 0]);
	}
	assert.equal(f.task().status, "BLOCKED");
});

test("missing step costs stay unavailable; session totals and stale events cannot trigger alerts", async (t) => {
	const f = await fixture(t, { maxCostUSD: 1 });
	await f.cmd("start Measure unknown cost");
	for (const seq of [1, 2, 3])
		f.emit({
			type: "session.step.failed",
			created: Date.now(),
			durable: { seq },
			data: {
				sessionID: "s",
				tokens: { input: 120, output: 5, cache: { read: 0, write: 0 } },
			},
		});
	await new Promise((resolve) => setImmediate(resolve));
	await f.r.session("s").metering;
	assert.match(await f.cmd("usage"), /Cost unavailable/);
	assert.equal(f.task().usage.steps, 3);
	assert.equal(f.notices.length, 0);
	await f.cmd("pause");
	f.r.measure("s", 4, { input: 100, read: 0, write: 0, output: 10, cost: 50 });
	assert.equal(f.task().usage.steps, 3);
});
