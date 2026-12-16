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

test("inspect RPC returns structured read-only Mission Control data without recovering saved tasks or leaking constraints", async (t) => {
	const f = await fixture(t);
	await f.cmd(
		'start {"objective":"Refactor cache layer","constraints":["TopSecretConstraint"],"criteria":["Tests pass","Zero regressions"]}',
	);
	await f.call({
		action: "update",
		data: JSON.stringify({
			plan: [
				{ label: "Profile hot path", depends: [], risk: "low" },
				{ label: "Patch eviction", depends: [0], risk: "high" },
			],
			done: 0,
		}),
	});
	const revision = f.task().revision;
	const g = await fixture(t, {}, f.store);
	const raw = await g.rpc.inspect({ sessionID: "s" });
	const inspected = channel.methods.inspect.output.parse(raw);

	assert.equal(inspected.task?.objective, "Refactor cache layer");
	assert.equal(inspected.task?.label, "Interrupted");
	assert.equal(inspected.task?.plan.length, 2);
	assert.equal(inspected.task?.plan[0].done, true);
	assert.equal(inspected.task?.plan[1].ready, true);
	assert.equal(inspected.task?.plan[1].risk, "high");
	assert.equal(inspected.task?.criteriaList.length, 2);
	assert.equal(inspected.specialists.items.length, 6);
	assert.equal(inspected.history.length, 1);
	assert.doesNotMatch(JSON.stringify(inspected), /TopSecretConstraint/);
	// Strictly read-only: did not create session state or bump revision
	assert.equal(g.r.sessions.size, 0);
	assert.equal((await g.store.load()).tasks[0].revision, revision);
});

test("action RPC runs explicit user TUI actions through command pipeline and emits changed", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Ship new sidebar");
	const before = f.changes.length;
	const paused = channel.methods.action.output.parse(
		await f.rpc.action({ sessionID: "s", command: "pause" }),
	);
	assert.equal(paused.ok, true);
	assert.match(paused.text, /Paused/);
	assert.ok(f.changes.length > before);

	const enabled = channel.methods.action.output.parse(
		await f.rpc.action({ sessionID: "s", command: "enable ArchGuard" }),
	);
	assert.equal(enabled.ok, true);
	const view = await f.rpc.sidebar({ sessionID: "s" });
	assert.deepEqual(view.active, ["ArchGuard"]);

	const invalid = channel.methods.action.output.parse(
		await f.rpc.action({ sessionID: "s", command: "enable NotARealSpec" }),
	);
	assert.equal(invalid.ok, false);
	assert.equal(invalid.title, "Action needed");
	assert.doesNotMatch(invalid.text, /NotARealSpec/);
});
