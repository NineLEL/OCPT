import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fixture } from "./fixture.mjs";
const update = (f, data) =>
	f.call({ action: "update", data: JSON.stringify(data) });
const step = { label: "Check tax", risk: "low", depends: [] };
const check = {
	tool: "shell",
	input: { command: "npm test" },
	id: "test_1",
	sessionID: "s",
};
async function run(
	f,
	event = check,
	result = { metadata: { exitCode: 0 }, content: "14 passed" },
) {
	await f.hooks["execute.before"](event);
	await f.hooks["execute.after"]({ ...event, status: "completed", result });
}
test("one command and one stable dispatcher; dormant requests carry no extra messages", async (t) => {
	const f = await fixture(t);
	assert.deepEqual(
		f.tools.map((x) => x.name),
		["ocpt"],
	);
	assert.deepEqual(
		f.commands.map((x) => x.name),
		["ocpt"],
	);
	const e = await f.context();
	assert.deepEqual(e.system, []);
	assert.deepEqual(e.tools.ocpt, { input: {} });
	assert.deepEqual(e.messages, []);
	assert.equal(f.r.session("s").router.active.size, 0);
	assert.equal(f.sent.length, 0);
	await f.commands[0].execute({ sessionID: "s", prompt: { text: "status" } });
	assert.match(f.notices[0].text, /No task/);
	assert.equal(f.sent.length, 0);
});
test("progress reserves a single continuation despite duplicate and concurrent idle notifications", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Check tax");
	await f.context();
	await update(f, { plan: [step], done: 0 });
	await Promise.all([f.idle(), f.idle()]);
	await f.idle();
	assert.equal(f.task().cycles, 1);
	assert.equal(f.sent.length, 2);
	assert.equal(f.sent[1].delivery, "queue");
	assert.notEqual(f.sent[0].id, f.sent[1].id);
	assert.equal(f.sent[1].model, undefined);
});
test("no progress blocks; balanced mode tolerates fewer stalls", async (t) => {
	for (const [mode, count] of [
		["deep", 2],
		["balanced", 1],
	]) {
		const f = await fixture(t, { mode });
		await f.cmd("start Work");
		for (let i = 0; i < count; i++) {
			await f.context();
			await f.idle();
		}
		assert.equal(f.task().status, "BLOCKED");
		assert.equal(f.sent.length, count);
		assert.match(f.task().waiting.reason, /progress/);
	}
});
test("pending background work and external waits do not poll or admit work", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Check build");
	await f.context();
	await f.idle([{ sessionID: "s", kind: "shell" }]);
	assert.equal(f.sent.length, 1);
	await update(f, { wait: "Build pending", condition: "Artifact available" });
	await f.idle();
	assert.equal(f.task().status, "WAITING");
	assert.equal(f.sent.length, 1);
	assert.match(await f.cmd("status"), /Artifact available/);
});
test("pause, resume and stop interrupt continuation independently of the model", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Check build");
	await f.context();
	await f.cmd("pause");
	await f.idle();
	assert.equal(f.sent.length, 1);
	await f.cmd("resume");
	assert.equal(f.sent.length, 2);
	await f.cmd("stop");
	assert.equal(f.task().status, "CANCELLED");
	await assert.rejects(f.cmd("resume"));
});
test("user prompt interrupts a pending idle check and its text is never copied into state", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Work");
	await f.context();
	let release;
	f.host.permission.list = () =>
		new Promise((resolve) => {
			release = resolve;
		});
	const idle = f.idle();
	await f.hooks.prompt({
		sessionID: "s",
		prompt: { text: "Change direction, private payload" },
	});
	release([]);
	await idle;
	assert.equal(f.sent.length, 1);
	assert.equal(f.task().status, "WAITING");
	assert.doesNotMatch(await readFile(f.store.path, "utf8"), /private payload/);
});
test("host validation and permissions apply before state changes", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Work");
	f.host.permission.assert = async () => {
		throw Error("rejected");
	};
	await assert.rejects(update(f, { done: 0 }), /rejected/);
	f.host.permission.list = async () => [{}];
	await f.context();
	await f.idle();
	assert.equal(f.task().status, "WAITING");
	assert.match(f.task().waiting.reason, /Permission/);
});
test("clean reload during a read preserves progress and admits only one continuation", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Check tax");
	await update(f, { plan: [step], done: 0 });
	await run(f);
	await f.hooks["execute.before"]({ ...check, tool: "read", id: "read1" });
	const saved = f.task();
	f.close();
	const g = await fixture(t, {}, f.store);
	g.host.session.get = async () => ({ time: { busy: 20, idle: 10 } });
	await g.cmd("status");
	assert.deepEqual(g.task(), saved);
	assert.equal(g.r.session("s").suspended, false);
	await g.idle();
	assert.equal(g.sent.length, 0);
	const e = await g.context();
	assert.doesNotMatch(JSON.stringify(e.messages), /Persistent work suspended/);
	await Promise.all([g.idle(), g.idle()]);
	assert.equal(g.sent.length, 1);
});
test("reload preserves pauses and permission denials during a busy turn", async (t) => {
	for (const reason of ["Paused by user", "Permission denied"]) {
		const f = await fixture(t);
		await f.cmd("start Check tax");
		if (reason === "Paused by user") await f.cmd("pause");
		else await f.r.interrupt("s", reason);
		const saved = f.task();
		f.close();
		const g = await fixture(t, {}, f.store);
		g.host.session.get = async () => ({ time: { busy: 20 } });
		await g.context();
		assert.deepEqual(g.task(), saved);
		assert.equal(g.r.session("s").suspended, true);
		await g.idle();
		assert.equal(g.sent.length, 0);
	}
});
test("reload waits on pending permissions, unavailable host state or idle sessions", async (t) => {
	for (const mode of ["pending", "unavailable", "idle"]) {
		const f = await fixture(t);
		await f.cmd("start Check tax");
		f.close();
		const g = await fixture(t, {}, f.store);
		g.host.session.get = async () => ({
			time: { busy: 10, idle: mode === "idle" ? 20 : 5 },
		});
		if (mode === "pending") g.host.permission.list = async () => [{}];
		if (mode === "unavailable")
			g.host.permission.list = async () => {
				throw Error("offline");
			};
		await g.context();
		assert.match(g.task().waiting.reason, new RegExp(mode));
		await g.idle();
		assert.equal(g.sent.length, 0);
	}
});
test("runtime recovers interrupted write and requires reconciliation before another action", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Fix tax");
	const event = {
		...check,
		tool: "patch",
		input: { patchText: "unrelated raw content" },
	};
	await f.hooks["execute.before"](event);
	const id = f.task().id;
	f.close();
	const g = await fixture(t, {}, f.store);
	g.host.session.get = async () => ({ time: { busy: 20 } });
	assert.match(await g.cmd("status"), /Waiting.*\n[\s\S]*Runtime reloaded/);
	await g.cmd(`resume ${id}`, "new");
	assert.equal(g.r.session("new").task.recovery.uncertain, true);
	await assert.rejects(
		g.hooks["execute.before"]({ ...event, sessionID: "new" }),
		/Inspect/,
	);
	await g.call(
		{
			action: "update",
			data: '{"reconciled":"Read affected file and verified original content"}',
		},
		"new",
	);
	assert.equal(g.r.session("new").task.recovery.uncertain, false);
	assert.doesNotMatch(
		await readFile(g.store.path, "utf8"),
		/unrelated raw content/,
	);
});
test("model switch restores neutral scope, milestones, decisions, evidence without duplicate injection", async (t) => {
	const f = await fixture(t);
	await f.cmd(
		'start {"objective":"Fix tax","criteria":["Totals","Rounding"],"constraints":["No deployment"]}',
	);
	const e = await f.context();
	await f.hooks.context(e);
	assert.equal(e.system.length, 0);
	assert.equal(e.messages.length, 1);
	assert.match(e.messages[0].content[0].text, /action=status/);
	await f.call({ action: "status" });
	await update(f, { plan: [step], done: 0, decision: "Use cents" });
	await run(f);
	await update(f, {
		criterion: 0,
		summary: "14 passed",
		proof: f.task().proofs[0].id,
	});
	const other = await f.context({
		model: { id: "second", providerID: "relay" },
	});
	assert.match(other.messages.at(-1).content[0].text, /action=status/);
	const restored = (await f.call({ action: "status" })).content;
	for (const term of [
		"No deployment",
		"Use cents",
		"Check tax",
		"14 passed",
		"Rounding",
		"done",
	])
		assert.ok(restored.includes(term));
	assert.doesNotMatch(
		await readFile(f.store.path, "utf8"),
		/providerID|relay|second|npm test/,
	);
});
test("missing tool slot or explicit model tool limitation blocks generation loop", async (t) => {
	for (const arg of [
		{ tools: {} },
		{ model: { id: "plain", providerID: "local" } },
	]) {
		const f = await fixture(t);
		await f.cmd("start Work");
		const e = await f.context(arg);
		assert.match(e.messages.at(-1).content[0].text, /unavailable/);
		assert.deepEqual(e.system, []);
		if (arg.tools) assert.deepEqual(e.tools, {});
		await f.idle();
		assert.equal(f.sent.length, 1);
		assert.equal(f.task().status, "BLOCKED");
	}
});
test("verified completion requires a real observed check and ignores ordinary shell success", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Fix tax");
	await f.context();
	await run(f, { ...check, input: { command: "echo yes" } });
	assert.equal(f.task().proofs.length, 0);
	await run(f);
	const proof = f.task().proofs[0].id;
	await update(f, { criterion: 0, summary: "Tax total test passes", proof });
	assert.equal(f.task().status, "COMPLETED");
	await f.idle();
	assert.equal(f.sent.length, 1);
});
test("subsequent mutation invalidates proofs; failures or background admission cannot be evidence", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Work");
	await run(f);
	const proof = f.task().proofs[0].id;
	await run(f, { ...check, tool: "edit" });
	await assert.rejects(update(f, { criterion: 0, summary: "stale", proof }));
	await run(f, { ...check, input: { command: "npm test", background: true } });
	await run(f, check, {
		content: "12 passed, 1 failed",
		metadata: { exitCode: 1 },
	});
	assert.equal(f.task().proofs.length, 0);
	await run(f, check, { metadata: { exitCode: 2 } });
	assert.equal(f.task().status, "BLOCKED");
});
test("failed admission persists wait instead of retrying blindly", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Work");
	await f.context();
	f.host.session.synthetic = async () => {
		throw Error("offline");
	};
	await f.idle();
	assert.equal(f.task().status, "WAITING");
	assert.equal(f.task().cycles, 1);
});
test("interruption, permission rejection and host failure events stop the active task", async (t) => {
	for (const type of [
		"session.execution.interrupted",
		"session.execution.failed",
		"permission.replied",
	]) {
		const f = await fixture(t);
		await f.cmd("start Work");
		await f.context();
		const done = new Promise((resolve) => {
			const interrupt = f.r.interrupt.bind(f.r);
			f.r.interrupt = async (...args) => {
				await interrupt(...args);
				resolve();
			};
		});
		f.emit({ type, data: { sessionID: "s", reply: "reject" } });
		await done;
		assert.equal(f.task().status, "WAITING");
		await f.idle();
		assert.equal(f.sent.length, 1);
	}
});
test("maximum requests only a one-shot host automation; only matching due message wakes task", async (t) => {
	const f = await fixture(t, { mode: "maximum" });
	await f.cmd("start Work");
	const at = Date.now() + 120000;
	await f.cmd(`schedule ${new Date(at).toISOString()}`);
	assert.equal(f.jobs[0].trigger.type, "at");
	assert.equal(f.task().status, "WAITING");
	const messages = [
		{
			role: "user",
			content: [{ type: "text", text: f.jobs[0].action.prompt }],
		},
	];
	await f.context({ messages });
	assert.equal(f.task().status, "WAITING");
	t.mock.method(Date, "now", () => at + 1);
	await f.context();
	assert.equal(f.task().status, "WAITING");
	await f.context({ messages });
	assert.equal(f.task().status, "IN_PROGRESS");
	assert.equal(f.task().recovery.scheduled, null);
});
test("pause cancels a schedule and disabled automations fall back to manual resume", async (t) => {
	const f = await fixture(t, { mode: "maximum" });
	const line = `schedule ${new Date(Date.now() + 120000).toISOString()}`;
	await f.cmd("start Work");
	await f.cmd(line);
	await f.cmd("pause");
	assert.equal(f.jobs.length, 0);
	await f.cmd("resume");
	f.host.experimental.automation.create = async () => {
		throw Error("disabled");
	};
	assert.match(await f.cmd(line), /unavailable/);
	assert.equal(f.task().status, "WAITING");
});
