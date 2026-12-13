import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./fixture.mjs";

function statusMessage(text) {
	return {
		role: "tool",
		content: [
			{
				type: "tool-result",
				id: "call",
				name: "ocpt",
				result: { type: "text", value: text },
			},
		],
	};
}

test("visible status keeps OCPT out of subsequent requests, including automatic continuation", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Run regression tests");
	await f.context();
	const status = await f.call({ action: "status" });
	const messages = [statusMessage(status.content)];
	const append = async () => {
		const e = await f.context({ messages });
		assert.equal(e.messages, messages, "no transient tail or history copy");
		assert.deepEqual(e.system, []);
	};
	await append();
	messages[0].content[0].result = {
		type: "content",
		value: [{ type: "text", text: `[tool label] ${status.content}\n` }],
	};
	await append();
	await f.call({
		action: "update",
		data: JSON.stringify({
			plan: [{ label: "Check", depends: [], risk: "low" }],
			done: 0,
		}),
	});
	for (let i = 0; i < 12; i++) {
		messages.push({
			role: "tool",
			content: [
				{
					type: "tool-result",
					id: `read-${i}`,
					name: "read",
					result: { type: "text", value: "ok" },
				},
			],
		});
		await append();
	}
	await f.idle();
	assert.equal(f.sent.length, 2);
	messages.push({
		role: "user",
		content: [{ type: "text", text: f.sent[1].text }],
	});
	await append();
	await f.cmd("pause");
	await f.cmd("resume");
	assert.match(
		(await f.context({ messages })).messages.at(-1).content[0].text,
		/action=status/,
	);
});

test("lost, redacted or obsolete status always triggers a fresh handoff", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Verify totals");
	await f.context();
	const reply = await f.call({ action: "status" });
	const original = statusMessage(reply.content);
	const needsStatus = async (messages, extra = {}) => {
		const e = await f.context({ messages, ...extra });
		assert.match(e.messages.at(-1).content[0].text, /action=status/);
	};
	await needsStatus([]);
	await needsStatus([statusMessage("[removed]")]);
	await needsStatus([
		statusMessage(reply.content.replace("Verify totals", "Change totals")),
	]);
	await needsStatus([
		{ role: "user", content: [{ type: "text", text: reply.content }] },
	]);
	await needsStatus([original], { model: { providerID: "other", id: "new" } });
	await f.context();
	await f.call({ action: "status" });
	await f.cmd("mode balanced");
	await needsStatus([original]);
});

test("status payload preserves explicit criteria but avoids repeating a long default objective", async (t) => {
	const f = await fixture(t);
	const objective = "Measure cart totals with an explicit rounding policy.";
	await f.cmd(`start ${objective}`);
	await f.context();
	const result = (await f.call({ action: "status" })).content;
	assert.equal(result.split(objective).length, 2);
	assert.deepEqual(JSON.parse(result).criteria, ["Same as objective"]);
	assert.doesNotMatch(result, /"revision"|"at":\d+/);
	await f.cmd("stop");
	await f.cmd(
		'start {"objective":"Verify","criteria":["Totals match","Shipping included"]}',
	);
	await f.context();
	assert.deepEqual(
		JSON.parse((await f.call({ action: "status" })).content).criteria,
		["Totals match", "Shipping included"],
	);
});

test("task, checkpoint, specialist and pause transitions preserve serialized prompt prefix", async (t) => {
	const f = await fixture(t);
	const request = {
		system: [{ type: "text", text: "Host instructions" }],
		tools: {
			ocpt: { input: f.tools[0].input, description: f.tools[0].description },
			read: { input: {} },
		},
		messages: [
			{ role: "user", content: [{ type: "text", text: "prior history" }] },
			{ role: "assistant", content: [{ type: "text", text: "prior reply" }] },
		],
	};
	const prefix = JSON.stringify(request).slice(0, -2);
	async function check() {
		const { system, tools, messages } = await f.context(
			structuredClone(request),
		);
		assert.ok(JSON.stringify({ system, tools, messages }).startsWith(prefix));
		assert.deepEqual(messages.slice(0, 2), request.messages);
		assert.ok(messages.length <= 3);
		const tail = messages[2]?.content[0].text ?? "";
		assert.doesNotMatch(
			tail,
			/revision|checkpoint|Cart totals|Use cents|\d{12}/,
		);
		return tail;
	}
	assert.equal(await check(), "");
	await f.cmd("start Cart totals");
	assert.match(await check(), /action=status/);
	assert.match((await f.call({ action: "status" })).content, /Cart totals/);
	const stable = await check();
	const reply = await f.call({
		action: "update",
		data: JSON.stringify({
			decision: "Use cents",
			plan: [{ label: "Verify", risk: "low", depends: [] }],
			done: 0,
		}),
	});
	assert.doesNotMatch(reply.content, /Cart totals|Use cents|checkpoint/);
	assert.equal(await check(), stable);
	await f.cmd("enable TestMind");
	assert.match(await check(), /TestMind/);
	assert.match((await f.call({ action: "status" })).content, /TestMind/);
	await f.cmd("disable TestMind");
	await f.cmd("pause");
	assert.match(await check(), /suspended/);
	await f.cmd("resume");
	assert.match(await check(), /action=status/);
});

test("reuse never hides a tool block or a failed check warning", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Check shipping");
	await f.context();
	const messages = [
		statusMessage((await f.call({ action: "status" })).content),
	];
	const check = {
		sessionID: "s",
		tool: "shell",
		id: "tests",
		input: { command: "npm test" },
	};
	await f.hooks["execute.before"](check);
	await f.hooks["execute.after"]({
		...check,
		status: "error",
		result: { content: "1 failed" },
	});
	assert.match(
		(await f.context({ messages })).messages.at(-1).content[0].text,
		/shorter stage/,
	);
	assert.match(
		(await f.context({ messages, tools: {} })).messages.at(-1).content[0].text,
		/unavailable/,
	);
	assert.equal(f.task().status, "BLOCKED");
});

test("cache command and AgentScope show only observed session counters, including zero", async (t) => {
	const f = await fixture(t);
	assert.match(await f.cmd("cache"), /unavailable/);
	await f.cmd("enable AgentScope");
	f.emit({
		type: "session.usage.updated",
		data: {
			sessionID: "s",
			tokens: { input: 50, output: 12, cache: { read: 4096, write: 0 } },
			cost: 0.1,
		},
	});
	await new Promise((resolve) => setImmediate(resolve));
	assert.match(
		await f.cmd("cache"),
		/98\.8% of session input read from cache\s+Uncached input\s+50\s+Cache read\s+4,096\s+Cache write\s+0\s+Output\s+12/,
	);
	assert.match(await f.cmd("cache", "other"), /unavailable/);
	const result = await f.call({
		action: "analyze",
		capability: "AgentScope",
		data: "{}",
	});
	assert.deepEqual(JSON.parse(result.content).usage.cache, {
		read: 4096,
		write: 0,
	});
	assert.equal(f.sent.length, 0);
});
