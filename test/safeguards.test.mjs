import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./fixture.mjs";
import { writeFile } from "node:fs/promises";
import ui from "../dist/tui.js";

test("mixed Node test output is a failure even when a pass count appears first", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Check totals");
	for (const mark of ["#", "ℹ"]) {
		const e = {
			sessionID: "s",
			id: mark,
			tool: "shell",
			input: { command: "node --test" },
		};
		await f.hooks["execute.before"](e);
		await f.hooks["execute.after"]({
			...e,
			status: "completed",
			result: { content: `${mark} pass 8\n${mark} fail 1` },
		});
		assert.equal(f.task().proofs.length, 0);
	}
	assert.equal(f.task().status, "BLOCKED");
});

test("one observed result cannot silently satisfy multiple criteria", async (t) => {
	const f = await fixture(t);
	await f.cmd('start {"objective":"Fix tax","criteria":["Totals","Rounding"]}');
	const e = {
		sessionID: "s",
		tool: "shell",
		id: "call",
		input: { command: "npm test -- totals" },
	};
	await f.hooks["execute.before"](e);
	await f.hooks["execute.after"]({
		...e,
		status: "completed",
		result: { metadata: { exitCode: 0 }, content: "1 passed" },
	});
	const proof = f.task().proofs[0].id;
	const submit = (criterion) =>
		f.call({
			action: "update",
			data: JSON.stringify({ criterion, proof, summary: "Totals passed" }),
		});
	await submit(0);
	await assert.rejects(submit(1));
	assert.equal(f.task().status, "VERIFYING");
});

test("high-impact proposals checkpoint and suspend instead of running or retrying", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Work");
	await f.context();
	const e = {
		sessionID: "s",
		id: "x",
		tool: "shell",
		input: { command: "npm install" },
	};
	await assert.rejects(f.hooks["execute.before"](e), /suspended/);
	assert.equal(f.task().status, "BLOCKED");
	assert.equal(f.task().recovery.pending.length, 0);
	await assert.rejects(f.hooks["execute.before"](e), /suspended/);
	await f.idle();
	assert.equal(f.sent.length, 1);
});
test("unreadable disk state does not break host context assembly or trigger continuation", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Work");
	await writeFile(f.store.path, "bad");
	await writeFile(`${f.store.path}.bak`, "bad");
	const g = await fixture(t, {}, f.store);
	const e = await g.context();
	assert.match(e.messages.at(-1).content[0].text, /storage error/);
	assert.deepEqual(e.system, []);
	await g.idle();
	assert.equal(g.sent.length, 0);
});
test("TUI RPC only presents the current session response and disposes subscription", async () => {
	let listener,
		closed = false;
	const messages = [];
	const cleanup = await ui.setup({
		client: {
			rpc: () => ({
				events: {
					on: (_, fn) => {
						listener = fn;
						return () => {
							closed = true;
						};
					},
				},
			}),
		},
		ui: {
			router: { current: () => ({ type: "session", sessionID: "s" }) },
			toast: { show: (p) => messages.push(p.message) },
			dialog: { alert: (p) => messages.push(p.message) },
		},
	});
	listener({ data: { sessionID: "other", text: "not here" } });
	listener({ data: { sessionID: "s", text: "Paused" } });
	listener({ data: { sessionID: "s", text: "x".repeat(150) } });
	assert.deepEqual(messages, ["Paused", "x".repeat(150)]);
	cleanup();
	assert.equal(closed, true);
});

test("ReviewPilot blocks edit tools while allowing local diff; explicit disable releases guard", async (t) => {
	const f = await fixture(t);
	await f.cmd("enable ReviewPilot");
	const before = f.hooks["execute.before"];
	const edit = { sessionID: "s", id: "1", tool: "patch", input: {} };
	await assert.rejects(before(edit), /read-only/);
	await before({
		...edit,
		tool: "shell",
		input: { command: "git diff --cached" },
	});
	await f.cmd("disable ReviewPilot");
	await before(edit);
});
test("multiple successful checks cover distinct criteria; next check preserves earlier evidence", async (t) => {
	const f = await fixture(t);
	await f.cmd('start {"objective":"Fix cart","criteria":["Totals","Build"]}');
	for (const [criterion, command] of ["npm test", "npm run build"].entries()) {
		const e = {
			sessionID: "s",
			tool: "shell",
			id: `call${criterion}`,
			input: { command },
		};
		await f.hooks["execute.before"](e);
		await f.hooks["execute.after"]({
			...e,
			status: "completed",
			result: {
				metadata: { exitCode: 0 },
				content: criterion === 0 ? "4 passed" : "",
			},
		});
		const proof = f.task().proofs.at(-1).id;
		await f.call({
			action: "update",
			data: JSON.stringify({ criterion, proof, summary: `${command} passed` }),
		});
	}
	assert.equal(f.task().status, "COMPLETED");
	assert.equal(f.task().evidence.length, 2);
});
test("a waiting task can be verified by the user without another generation", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Check visual alignment");
	await f.cmd("pause");
	await f.cmd("attest 0 Observed equal margins at 320px and 1280px");
	assert.equal(f.task().status, "COMPLETED");
	assert.equal(f.sent.length, 1);
});
test("another live session cannot take over running work; paused work transfers once", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Work");
	const line = `resume ${f.task().id}`;
	await assert.rejects(f.cmd(line, "b"), /Pause/);
	await f.cmd("pause");
	await f.cmd(line, "b");
	assert.equal(f.task(), undefined);
	assert.equal(f.r.session("b").task.session, "b");
});
