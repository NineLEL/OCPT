import assert from "node:assert/strict";
import test from "node:test";
import { testRender } from "@opentui/solid";
import { createSignal } from "solid-js";
import plugin from "../dist/tui.js";
import { fixture } from "./fixture.mjs";

async function mount(t, f, width = 32) {
	const listeners = new Map();
	let slot;
	const [session, setSession] = createSignal("s");
	const ctx = {
		client: {
			rpc: () => ({
				sidebar: (args) => f.rpc.sidebar(args),
				events: {
					on: (name, handler) => {
						listeners.set(name, handler);
						return () => listeners.delete(name);
					},
				},
			}),
		},
		data: {
			session: {
				get: () => ({
					location: { directory: "project" },
					tokens: { input: 25, cache: { read: 75, write: 0 } },
				}),
			},
		},
		theme: {
			text: {
				base: "#ffffff",
				muted: "#bbbbbb",
				feedback: Object.fromEntries(
					["info", "warning", "error", "success"].map((k) => [
						k,
						{ base: "#00ff99" },
					]),
				),
			},
		},
		ui: {
			slot: (claim) => {
				slot = claim;
				return () => {
					slot = undefined;
				};
			},
		},
	};
	const cleanup = await plugin.setup(ctx);
	assert.equal(slot.prepend, "sidebar.content");
	const view = await testRender(
		() =>
			slot.render({
				get sessionID() {
					return session();
				},
			}),
		{ width, height: 16 },
	);
	t.after(() => {
		view.renderer.destroy();
		cleanup();
		assert.equal(listeners.size, 0);
	});
	return {
		view,
		setSession,
		refresh: () =>
			listeners.get("changed")({
				data: { sessionID: session() },
				location: { directory: "project" },
			}),
	};
}

test("native sidebar renders progress, changes live, collapses and clears on session switch", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Verify cart totals");
	await f.cmd("enable TestMind");
	await f.call({
		action: "update",
		data: JSON.stringify({
			plan: [
				{ label: "Read", depends: [], risk: "low" },
				{ label: "Check tax", depends: [0], risk: "low" },
			],
			done: 0,
		}),
	});
	const { view, refresh, setSession } = await mount(t, f);
	const frame = await view.waitForFrame((text) => text.includes("Check tax"));
	for (const term of [
		"OCPT",
		"Verify cart totals",
		"1/2",
		"0/1",
		"TestMind",
		"75.0%",
		"/ocpt status",
	])
		assert.ok(frame.includes(term), frame);
	await f.cmd("pause");
	await refresh();
	await view.waitForFrame(
		(text) => text.includes("/ocpt resume") && text.includes("Paused"),
	);
	assert.match(view.captureCharFrame(), /Cycle 0\/6/);
	assert.doesNotMatch(view.captureCharFrame(), /Paused by user|Waiting/);
	await view.mockMouse.click(2, 0);
	await view.waitForFrame(
		(text) => text.includes("▸ OCPT") && !text.includes("Verify cart totals"),
	);
	setSession("elsewhere");
	await view.waitForFrame((text) => !text.includes("OCPT"));
});

test("AgentScope displays a low-cache warning, objective budget and spec size in the native sidebar", async (t) => {
	const f = await fixture(t, { maxUncachedInput: 10000 });
	await f.cmd(`start # Check totals\n${"Invoice requirements. ".repeat(65)}`);
	for (let i = 1; i <= 3; i++)
		f.r.measure("s", i, {
			input: 1500,
			read: 500,
			write: 0,
			output: 12,
			cost: 0.01,
		});
	await f.r.session("s").metering;
	const { view } = await mount(t, f, 36);
	const frame = await view.waitForFrame((text) => text.includes("Low cache"));
	for (const term of ["Spec", "25.0%", "$0.0300", "4500/10000", "75.0%"])
		assert.ok(frame.includes(term), frame);
});

test("a session without work has no card, while a specialist alone gets a compact header", async (t) => {
	const f = await fixture(t);
	const get = f.rpc.sidebar;
	const loaded = Promise.withResolvers();
	f.rpc.sidebar = (args) =>
		get(args).then((result) => {
			loaded.resolve(result);
			return result;
		});
	const { view, refresh } = await mount(t, f);
	assert.deepEqual(await loaded.promise, { active: [], task: null });
	await view.renderOnce();
	assert.equal(view.captureCharFrame().trim(), "");
	await f.cmd("enable DevFlow");
	await refresh();
	const screen = await view.waitForFrame((text) => text.includes("DevFlow"));
	assert.match(screen, /Specialists/);
	assert.doesNotMatch(screen, /Steps|Checks/);
	await f.cmd("disable DevFlow");
	await refresh();
	await view.waitForFrame((text) => !text.includes("OCPT"));
});

test("a stale response cannot replace the current session card", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Old private objective");
	const old = await f.rpc.sidebar({ sessionID: "s" });
	await f.cmd("start New objective", "other");
	const get = f.rpc.sidebar;
	const late = Promise.withResolvers();
	f.rpc.sidebar = (args) => (args.sessionID === "s" ? late.promise : get(args));
	const { view, setSession } = await mount(t, f, 26);
	setSession("other");
	await view.waitForFrame((text) => text.includes("New objective"));
	late.resolve(old);
	await view.flush();
	assert.doesNotMatch(view.captureCharFrame(), /private/);
	assert.match(view.captureCharFrame(), /New objective/);
});
