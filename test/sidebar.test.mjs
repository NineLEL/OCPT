import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./fixture.mjs";
import { channel } from "../dist/rpc.js";

test("sidebar reads a saved session without recovering it or exposing other session data", async (t) => {
	const f = await fixture(t);
	await f.cmd(
		'start {"objective":"Check totals","constraints":["Confidential decision"]}',
	);
	const revision = f.task().revision;
	const g = await fixture(t, {}, f.store);
	const view = await g.rpc.sidebar({ sessionID: "s" });
	assert.equal(view.task.objective, "Check totals");
	assert.equal(view.task.label, "Interrupted");
	assert.doesNotMatch(
		JSON.stringify(view),
		/Confidential|recovery|checkpoints/,
	);
	assert.deepEqual(await g.rpc.sidebar({ sessionID: "other" }), {
		active: [],
		task: null,
	});
	assert.equal(g.r.sessions.size, 0);
	assert.equal((await g.store.load()).tasks[0].revision, revision);
	assert.deepEqual(g.sent, []);
});

test("sidebar progress separates steps from checks, hides completed actions and limits invalidations", async (t) => {
	const f = await fixture(t, { maxCycles: 4 });
	const run = (text) =>
		f.commands[0].execute({ sessionID: "s", prompt: { text } });
	const view = async () =>
		channel.methods.sidebar.output.parse(
			await f.rpc.sidebar({ sessionID: "s" }),
		);
	await run("start Compare invoices");
	await f.call({
		action: "update",
		data: JSON.stringify({
			plan: [
				{ label: "Read totals", depends: [], risk: "low" },
				{ label: "Check tax", depends: [0], risk: "low" },
			],
			done: 0,
		}),
	});
	const { task } = await view();
	assert.equal(task.done, 1);
	assert.equal(task.steps, 2);
	assert.equal(task.verified, 0);
	assert.equal(task.limit, 4);
	assert.equal(task.focus, "Next: Check tax");
	const count = f.changes.length;
	await run("status");
	await run("status");
	assert.equal(f.changes.length, count);
	await run("enable TestMind");
	assert.deepEqual((await view()).active, ["TestMind"]);
	await run("pause");
	assert.equal((await view()).task.label, "Paused");
	assert.match((await view()).task.hint, /resume/);
	await run("stop");
	assert.equal((await view()).task.focus, "");
	assert.equal((await view()).task.label, "Cancelled");
	assert.ok(f.changes.length > count);
	for (const p of f.changes) assert.deepEqual(p, { sessionID: "s" });
});

test("human-readable errors and guide headings do not echo invalid input", async (t) => {
	const f = await fixture(t);
	const ask = async (text) => {
		await f.commands[0].execute({ sessionID: "s", prompt: { text } });
		return f.notices.at(-1);
	};
	assert.match((await ask("help")).text, /Control the run/);
	const invalid = await ask("start {bad private input");
	assert.equal(invalid.error, true);
	assert.match(invalid.text, /JSON/);
	assert.doesNotMatch(invalid.text, /private input/);
	assert.match(
		(await ask(`start ${"a ".repeat(16001)}`)).text,
		/32000 characters/,
	);
	assert.equal((await ask("status")).title, "Task overview");
	assert.equal(f.sent.length, 0);
});
