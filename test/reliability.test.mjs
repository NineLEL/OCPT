import assert from "node:assert/strict";
import test from "node:test";
import { route } from "../dist/capabilities/registry.js";
import { fixture } from "./fixture.mjs";

const shell = (id, command = "node --test") => ({
	sessionID: "s",
	id,
	tool: "shell",
	input: { command },
});
const edit = { sessionID: "s", id: "edit", tool: "patch", input: {} };
const start = (f, e) => f.hooks["execute.before"](e);
const finish = (f, e, content = "", exitCode = 0) =>
	f.hooks["execute.after"]({
		...e,
		status: "completed",
		result: { content, metadata: { exitCode } },
	});
async function run(f, e, content) {
	await start(f, e);
	await finish(f, e, content);
}
const submit = (f, criterion, proof) =>
	f.call({
		action: "update",
		data: JSON.stringify({ criterion, proof, summary: "Check passed" }),
	});
async function cart(t) {
	const f = await fixture(t);
	await f.cmd('start {"objective":"Check cart","criteria":["Totals","Build"]}');
	return f;
}

test("a check spanning a mutation is stale in either start order", async (t) => {
	for (const editFirst of [false, true]) {
		const f = await cart(t);
		const check = shell("test");
		await start(f, editFirst ? edit : check);
		await start(f, editFirst ? check : edit);
		await finish(f, edit);
		await finish(f, check, "# pass 4");
		assert.equal(f.task().proofs.length, 0);
		await run(f, shell("fresh"), "# pass 4");
		assert.equal(f.task().proofs.length, 1);
	}
});

test("intervening edits revoke credited evidence even before a paused task resumes", async (t) => {
	const f = await cart(t);
	await run(f, shell("test"), "2 passed");
	await submit(f, 0, f.task().proofs[0].id);
	await f.hooks.prompt({
		sessionID: "s",
		prompt: { text: "Change the cart calculation" },
	});
	await f.context();
	await run(f, edit);
	await run(f, { ...edit, id: "edit2" });
	assert.equal((await f.store.load()).tasks[0].evidence.length, 0);
	await f.cmd("attest 1 Confirmed the build");
	assert.equal(f.task().status, "WAITING");
	assert.deepEqual(
		f.task().evidence.map((e) => e.criterion),
		[1],
	);
});

test("empty, skipped-only and unconfirmed test runs cannot earn receipts", async (t) => {
	for (const [command, output] of [
		["node --test", "# tests 0\n# pass 0\n# fail 0"],
		["node --test", "ℹ tests 4\nℹ pass 0\nℹ skipped 4"],
		["npm test", ""],
		["pytest", "collected 0 items"],
		["go test ./...", "ok  example  0.1s [no tests to run]"],
		["jest", "Tests: 2 skipped, 2 total"],
		["jest", "Test Suites: 1 passed, 1 total\nTests: 0 total"],
		["node --test", "old log: 2 passed\n# tests 0\n# pass 0"],
		["dotnet test", "Failed: 1, Passed: 4, Total: 5"],
		["cargo test", "test result: ok. 0 passed; 0 failed"],
	]) {
		const f = await cart(t);
		await run(f, shell("empty", command), output);
		assert.equal(f.task().proofs.length, 0, command);
	}
});

test("positive runner summaries and non-test exit codes retain their check categories", async (t) => {
	const f = await cart(t);
	for (const [cmd, result, category] of [
		["npm test", "ℹ pass \x1b[32m4\x1b[0m\nℹ fail 0", "test"],
		["go test ./...", "ok  example  0.1s", "test"],
		["dotnet test", "Failed: 0, Passed: 4, Total: 4", "test"],
		["cargo test", "test result: ok. 1 passed; 0 failed", "test"],
		["npx tsc --noEmit", "", "typecheck"],
		["biome lint src", "", "lint"],
	]) {
		const count = f.task().proofs.length;
		await run(f, shell(cmd, cmd), result);
		assert.equal(f.task().proofs.length, count + 1, cmd);
		assert.equal(f.task().proofs.at(-1).check, category);
	}
});

test("duplicate sequential and racing resumes admit exactly one fresh turn", async (t) => {
	const f = await cart(t);
	await f.cmd("pause");
	await Promise.all([f.cmd("resume"), f.cmd(`resume ${f.task().id}`)]);
	await f.context();
	const revision = f.task().revision;
	await f.cmd("resume");
	assert.equal(f.task().revision, revision);
	assert.equal(f.sent.length, 2);
	assert.equal(f.task().recovery.count, 1);
	await f.idle();
	assert.equal(f.sent.length, 3);
});

test("parallel checks both count, but neither can finish a task while a tool is pending", async (t) => {
	const f = await cart(t);
	const a = shell("test"),
		b = shell("build", "npm run build");
	await Promise.all([start(f, a), start(f, b)]);
	await finish(f, a, "ℹ pass 9\nℹ fail 0");
	const proof = f.task().proofs[0]?.id;
	assert.ok(proof);
	await assert.rejects(submit(f, 0, proof));
	await finish(f, b);
	const receipts = (await f.store.load()).tasks[0].proofs;
	assert.deepEqual(
		receipts.map((r) => r.check),
		["test", "build"],
	);
	await submit(f, 0, proof);
	await submit(f, 1, receipts[1].id);
	assert.equal(f.task().status, "COMPLETED");
});

test("read-only probes preserve receipts but mixed shell commands revoke them", async (t) => {
	const f = await cart(t);
	await run(f, shell("test"), "# pass 1");
	const proof = f.task().proofs[0].id;
	for (const command of ["node --version", "git status --short", "pwd"]) {
		await run(f, shell(command, command));
		assert.equal(f.task().proofs[0]?.id, proof, command);
	}
	await run(f, shell("mixed", "node --version > version.txt"));
	await assert.rejects(submit(f, 0, proof));
});

test("project names preserve directive routing without treating mentions as commands", () => {
	for (const [request, name] of [
		[
			"Inspect OCPT Universal's architecture, run the existing test suite",
			"ArchGuard",
		],
		["Please review Widget’s staged changes", "ReviewPilot"],
		["Run my-app's regression tests", "TestMind"],
		["Coordinate Atlas branches", "DevFlow"],
		["Audit the Acme Tools dependencies", "SupplyGuard"],
		["Inspect OCPT Universal Architecture", "ArchGuard"],
		["Analyze OCPT Universal agent efficiency", "AgentScope"],
		["What is OCPT Universal's architecture?", undefined],
		["Inspect documentation about architecture", undefined],
		["Review why Foo tests fail", undefined],
	])
		assert.equal(route(request), name, request);
});
