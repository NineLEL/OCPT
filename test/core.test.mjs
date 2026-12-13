import test from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile, readdir } from "node:fs/promises";
import { dirname } from "node:path";
import { options } from "../dist/config.js";
import {
	create,
	covered,
	update,
	close,
	resume,
	verify,
	rest,
	beginVerification,
	evaluate,
} from "../dist/state.js";
import { Store } from "../dist/store.js";
import { workspace } from "./fixture.mjs";
const settings = options.parse({});
const make = (session = "a") =>
	create(
		session,
		{
			objective: "Fix checkout",
			criteria: ["Total correct", "Rounding tested"],
			constraints: ["Local only"],
			exclusions: ["No deploy"],
		},
		settings,
	);
const plan = [
	{ label: "Reproduce", depends: [], risk: "low" },
	{ label: "Fix rounding", depends: [0], risk: "medium" },
];
test("task retains structured scope and creation checkpoint", () => {
	const x = make();
	assert.equal(x.status, "PLANNING");
	assert.deepEqual(x.constraints, ["Local only"]);
	assert.equal(x.checkpoints[0].status, "PLANNING");
	assert.equal(x.mode, "deep");
	assert.equal(covered(x), false);
});
test("plan enforces dependencies, preserves completed steps and accepts refinements", () => {
	const x = make();
	assert.throws(() => update(x, { plan: [plan[1]] }));
	update(x, { plan, decision: "Use integer cents" });
	assert.throws(() => update(x, { done: 1 }));
	update(x, { done: 0 });
	assert.throws(() => update(x, { plan: [{ ...plan[0], label: "New" }] }));
	update(x, { plan: [plan[0], { ...plan[1], risk: "high" }] });
	assert.equal(x.plan[0].done, true);
	assert.throws(() => beginVerification(x));
	update(x, { done: 1 });
	beginVerification(x);
	assert.equal(x.status, "VERIFYING");
	assert.equal(x.checkpoints.at(-1).done.length, 2);
});
test("model claims, missing criterion and fabricated receipt are rejected", () => {
	const x = make();
	assert.throws(() => update(x, { status: "COMPLETED" }));
	assert.throws(() => update(x, { criterion: 0, summary: "looks good" }));
	assert.throws(() => verify(x, 0, "passed", "bogus"));
	assert.throws(() => verify(x, 9, "absent"));
	assert.equal(covered(x), false);
});
test("attestations cover all criteria exactly once; completed is terminal", () => {
	const x = make();
	verify(x, 0, "Compared invoice 125 to total 125");
	assert.throws(() => verify(x, 0, "duplicate"));
	assert.equal(x.status, "VERIFYING");
	verify(x, 1, "0.555 rounds to 0.56");
	assert.equal(x.status, "COMPLETED");
	assert.equal(x.lastVerified.verified.length, 2);
	assert.throws(() => resume(x, "b"));
	assert.throws(() => close(x));
});
test("wait, resume, cancellation and permanent failure transitions", () => {
	const x = make();
	rest(x, "Need artifact", "Resume after build");
	assert.equal(x.waiting.condition, "Resume after build");
	assert.equal(evaluate(x, settings), false);
	resume(x, "b");
	assert.equal(x.session, "b");
	close(x);
	assert.equal(x.status, "CANCELLED");
	assert.throws(() => update(x, { discovery: "x" }));
	const y = make();
	close(y, true);
	assert.equal(y.status, "FAILED");
});
test("time and cycle limits stop despite progress", () => {
	const x = make();
	assert.equal(
		evaluate(x, options.parse({ budgetMinutes: 1 }), x.since + 60000),
		false,
	);
	assert.match(x.waiting.reason, /budget/);
	resume(x, "a");
	x.progress++;
	assert.ok(evaluate(x, settings));
	x.progress++;
	assert.equal(evaluate(x, options.parse({ maxCycles: 1 })), false);
	assert.match(x.waiting.reason, /limit/);
});
test("strict input rejects credential-shaped facts, transcripts and out-of-range limits", () => {
	for (const objective of [
		"token=private",
		"-----BEGIN PRIVATE KEY-----",
		"Bearer abc",
		"https://example.org/?key=value",
		"apiKey: value",
		"sk-abcdefghijk",
	])
		assert.throws(() => create("s", { objective }, settings));
	assert.throws(() => update(make(), { messages: [] }));
	assert.throws(() => options.parse({ maxCycles: 0 }));
	assert.throws(() => options.parse({ provider: "other" }));
});
test("atomic reload ignores torn temporary writes and preserves validated checkpoint", async (t) => {
	const store = await workspace(t);
	await store.write((tasks) => tasks.push(make()));
	await store.change("a", (x) => update(x, { plan, done: 0 }));
	assert.equal(
		(await readdir(dirname(store.path))).some((p) => p.endsWith(".tmp")),
		false,
	);
	await writeFile(`${store.path}.bad.tmp`, "{");
	assert.deepEqual((await store.load()).tasks[0].checkpoints.at(-1).done, [0]);
});
test("invalid mutation rolls back and stores no sensitive values", async (t) => {
	const store = await workspace(t);
	await store.write((tasks) => tasks.push(make()));
	const raw = await readFile(store.path, "utf8");
	await assert.rejects(
		store.change("a", (x) => {
			x.decisions.push("password=secret");
		}),
	);
	assert.equal(await readFile(store.path, "utf8"), raw);
});
test("backup recovery blocks replay; two damaged copies fail closed", async (t) => {
	const store = await workspace(t);
	await store.write((tasks) => tasks.push(make()));
	await store.change("a", (x) => update(x, { discovery: "x" }));
	const raw = JSON.parse(await readFile(store.path, "utf8"));
	raw.tasks[0].checkpoints[0].done = [99];
	await writeFile(store.path, JSON.stringify(raw));
	const x = (await store.load()).tasks[0];
	assert.equal(x.status, "BLOCKED");
	assert.equal(x.recovery.uncertain, true);
	await writeFile(`${store.path}.bak`, "bad");
	await assert.rejects(
		store.write(() => {}),
		/Damaged/,
	);
});
test("v1 migration supplies new fields; unknown versions never downgrade", async (t) => {
	const store = await workspace(t);
	await store.write((tasks) => tasks.push(make()));
	const old = make();
	delete old.activations;
	delete old.recovery.scheduled;
	await writeFile(store.path, JSON.stringify({ version: 1, tasks: [old] }));
	await store.change("a", (x) => update(x, { decision: "Use existing API" }));
	assert.equal(JSON.parse(await readFile(store.path, "utf8")).version, 3);
	await writeFile(store.path, '{"version":4}');
	await assert.rejects(store.load(), /Upgrade/);
});
test("independent store instances serialize competing updates without losing steps", async (t) => {
	const a = await workspace(t);
	const dir = dirname(dirname(a.path));
	const b = new Store(dir, "workspace", dir);
	assert.equal(a.path, b.path);
	await a.write((tasks) => tasks.push(make()));
	await Promise.all(
		Array.from({ length: 8 }, (_, i) =>
			(i % 2 ? a : b).change("a", (x) => update(x, { discovery: `fact ${i}` })),
		),
	);
	const [x] = (await a.load()).tasks;
	assert.equal(new Set(x.discoveries).size, 8);
	assert.equal(x.revision, 8);
	await assert.rejects(b.write((tasks) => tasks.push(make())));
});
test("workspace namespaces and hostile path fragments stay isolated", async (t) => {
	const a = await workspace(t);
	const root = dirname(dirname(a.path));
	const b = new Store(root, "../../other:unsafe", root);
	await a.write((tasks) => tasks.push(make()));
	assert.equal((await b.load()).tasks.length, 0);
	assert.equal(dirname(dirname(b.path)), root);
});
