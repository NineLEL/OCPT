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

async function mountAll(t, f, extra = {}) {
	const listeners = new Map();
	const slots = new Map();
	const keymapLayers = [];
	let panelState;
	let dialogElement;
	const toasts = [];
	const [session, setSession] = createSignal("s");
	const ctx = {
		client: {
			rpc: () => ({
				sidebar: (args) => f.rpc.sidebar(args),
				inspect: (args) => f.rpc.inspect(args),
				action: (args) => f.rpc.action(args),
				brainSearch: (args) => f.rpc.brainSearch(args),
				inspectTask: (args) => f.rpc.inspectTask(args),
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
				faint: "#777777",
				feedback: Object.fromEntries(
					["info", "warning", "error", "success"].map((k) => [
						k,
						{ base: "#00ff99", muted: "#00aa66" },
					]),
				),
			},
			border: { base: "#444444" },
			background: {
				raised: { base: "#18181b", high: "#27272a", max: "#3f3f46" },
				feedback: Object.fromEntries(
					["info", "warning", "error", "success"].map((k) => [
						k,
						{ base: "#1e293b" },
					]),
				),
			},
		},
		keymap: {
			layer: (factory) => {
				keymapLayers.push(factory);
			},
		},
		ui: {
			router: {
				current: () => ({ type: "session", sessionID: session() }),
			},
			toast: {
				show: (opts) => toasts.push(opts),
			},
			dialog: {
				set: () => {},
				show: (render) => {
					dialogElement = render;
				},
				clear: () => {
					dialogElement = undefined;
				},
				alert: async () => {},
			},
			panel: {
				open: (name) => {
					panelState = { name, sessionID: session() };
					return true;
				},
				close: () => {
					panelState = undefined;
				},
				current: () => panelState,
			},
			slot: (claim) => {
				const key = claim.prepend ?? claim.append;
				slots.set(key, claim);
				return () => slots.delete(key);
			},
		},
		...extra,
	};
	const cleanup = await plugin.setup(ctx);
	t.after(() => {
		cleanup();
		assert.equal(listeners.size, 0);
	});
	return {
		ctx,
		slots,
		keymapLayers,
		toasts,
		getPanel: () => panelState,
		getDialog: () => dialogElement,
		setSession,
		refresh: () =>
			listeners.get("changed")?.({
				data: { sessionID: session() },
				location: { directory: "project" },
			}),
		emitNotice: (data) =>
			listeners.get("notice")?.({
				data,
				location: { directory: "project" },
			}),
	};
}

test("sidebar tabs switch live between Overview, Plan, Brain and Tools and open Mission Control panel", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Refactor payment gateway and verify tests");
	await f.cmd("enable TestMind");
	await f.call({
		action: "update",
		data: JSON.stringify({
			plan: [
				{ label: "Audit gateway", depends: [], risk: "low" },
				{ label: "Patch retry logic", depends: [0], risk: "high" },
			],
			done: 0,
		}),
	});
	const env = await mountAll(t, f);
	assert.ok(env.slots.has("sidebar.content"));
	assert.ok(env.slots.has("sidebar.footer"));
	assert.ok(env.slots.has("prompt.footer.status"));
	assert.ok(env.slots.has("session.composer.top"));
	assert.ok(env.slots.has("session.panel"));

	// Check command palette registration
	assert.equal(env.keymapLayers.length, 1);
	const commands = env.keymapLayers[0]().commands;
	assert.ok(commands.some((c) => c.id === "ocpt.panel.toggle" && c.palette));
	assert.ok(commands.some((c) => c.id === "ocpt.menu" && c.palette));
	assert.ok(commands.some((c) => c.id === "ocpt.specialists" && c.palette));

	const view = await testRender(
		() => env.slots.get("sidebar.content").render({ sessionID: "s" }),
		{ width: 36, height: 16 },
	);
	t.after(() => view.renderer.destroy());

	const overview = await view.waitForFrame((text) =>
		text.includes("Patch retry logic"),
	);
	assert.ok(overview.includes("Now"), overview);
	assert.ok(overview.includes("Plan"), overview);
	assert.ok(overview.includes("Brain"), overview);
	assert.ok(overview.includes("Panel↗"), overview);

	// Click "Plan" tab on the tab bar row
	const lines = overview.split("\n");
	const tabRow = lines.findIndex(
		(l) => l.includes("Now") && l.includes("Plan") && l.includes("Brain"),
	);
	assert.ok(tabRow >= 0, overview);
	const planCol = lines[tabRow].indexOf("Plan");
	await view.mockMouse.click(planCol + 1, tabRow);
	const planFrame = await view.waitForFrame(
		(text) => text.includes("Audit gateway") && text.includes("Verification"),
	);
	assert.ok(planFrame.includes("✓ Audit gateway"), planFrame);
	assert.ok(planFrame.includes("▶ Patch retry logic !"), planFrame);

	// Click "Panel↗" to open Mission Control panel
	const panelLines = planFrame.split("\n");
	const panelRow = panelLines.findIndex((l) => l.includes("Panel↗"));
	const panelCol = panelLines[panelRow].indexOf("Panel↗");
	await view.mockMouse.click(panelCol + 1, panelRow);
	assert.equal(env.getPanel()?.name, "ocpt");
});

test("Mission Control panel renders Plan, Brain, Specialists, Telemetry and History tabs interactively", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Optimize search indexing");
	await f.call({
		action: "update",
		data: JSON.stringify({
			plan: [
				{ label: "Benchmark queries", depends: [], risk: "low" },
				{ label: "Add trigram index", depends: [0], risk: "medium" },
			],
			done: 0,
		}),
	});
	const inspectLoaded = Promise.withResolvers();
	const rawInspect = f.rpc.inspect;
	f.rpc.inspect = (args) =>
		rawInspect(args).then((result) => {
			inspectLoaded.resolve(result);
			return result;
		});
	const env = await mountAll(t, f);
	let fullscreen = false;
	let closed = false;
	const view = await testRender(
		() =>
			env.slots.get("session.panel").render({
				name: "ocpt",
				sessionID: "s",
				width: 68,
				presentation: fullscreen ? "fullscreen" : "panel",
				focused: true,
				focus: () => {},
				close: () => {
					closed = true;
				},
				toggleFullscreen: () => {
					fullscreen = !fullscreen;
				},
			}),
		{ width: 68, height: 24 },
	);
	t.after(() => view.renderer.destroy());

	await inspectLoaded.promise;
	const planScreen = await view.waitForFrame((text) =>
		text.includes("Benchmark queries"),
	);
	assert.ok(planScreen.includes("OCPT Mission Control"), planScreen);
	assert.ok(planScreen.includes("✓ 1. Benchmark queries"), planScreen);
	assert.ok(planScreen.includes("▶ 2. Add trigram index"), planScreen);

	// Switch to Specialists tab and enable ArchGuard with a click
	const tabLine = planScreen.split("\n")[1];
	const specCol = tabLine.indexOf("Specialists");
	await view.mockMouse.click(specCol + 1, 1);
	const specScreen = await view.waitForFrame((text) =>
		text.includes("On-Demand Specialists"),
	);
	assert.ok(specScreen.includes("ArchGuard"), specScreen);
	assert.ok(specScreen.includes("[Auto: ON]"), specScreen);

	// Click [Enable] on ArchGuard row
	const refreshedAfterEnable = Promise.withResolvers();
	const prevInspect = f.rpc.inspect;
	f.rpc.inspect = (args) =>
		prevInspect(args).then((result) => {
			if (
				result.specialists.items.some(
					(item) => item.name === "ArchGuard" && item.state === "active",
				)
			) {
				refreshedAfterEnable.resolve(result);
			}
			return result;
		});
	const archRow = specScreen
		.split("\n")
		.findIndex((l) => l.includes("ArchGuard"));
	const enableCol = specScreen.split("\n")[archRow].indexOf("[Enable]");
	await view.mockMouse.click(enableCol + 1, archRow);
	await refreshedAfterEnable.promise;
	await view.waitForFrame((text) => text.includes("● ArchGuard"));

	// Switch to Telemetry tab
	const teleCol = view.captureCharFrame().split("\n")[1].indexOf("Telemetry");
	await view.mockMouse.click(teleCol + 1, 1);
	const teleScreen = await view.waitForFrame((text) =>
		text.includes("Session Tool Health"),
	);
	assert.ok(teleScreen.includes("AgentScope"), teleScreen);

	// Switch to History tab
	const histCol = teleScreen.split("\n")[1].indexOf("History");
	await view.mockMouse.click(histCol + 1, 1);
	const histScreen = await view.waitForFrame((text) =>
		text.includes("Recent Workspace Objectives"),
	);
	assert.ok(histScreen.includes("Optimize search indexing"), histScreen);

	// Test header [Full] and [✕] buttons
	const header = histScreen.split("\n")[0];
	await view.mockMouse.click(header.indexOf("[Full]") + 1, 0);
	assert.equal(fullscreen, true);
	await view.mockMouse.click(header.indexOf("[✕]") + 1, 0);
	assert.equal(closed, true);
});

test("prompt footer pill and composer attention banner react to task state and notices use rich dialog", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Deploy checkout v2");
	const env = await mountAll(t, f);

	// Prompt footer status pill shows live status and toggles panel on click
	const footerView = await testRender(
		() => env.slots.get("prompt.footer.status").render({ sessionID: "s" }),
		{ width: 40, height: 2 },
	);
	t.after(() => footerView.renderer.destroy());
	const pill = await footerView.waitForFrame((text) => text.includes("OCPT"));
	assert.ok(pill.includes("Planning"), pill);
	await footerView.mockMouse.click(2, 0);
	assert.equal(env.getPanel()?.name, "ocpt");

	// Composer attention banner is hidden while running smoothly, appears on pause
	const bannerView = await testRender(
		() => env.slots.get("session.composer.top").render({ sessionID: "s" }),
		{ width: 64, height: 3 },
	);
	t.after(() => bannerView.renderer.destroy());
	await bannerView.renderOnce();
	assert.equal(bannerView.captureCharFrame().trim(), "");

	await f.cmd("pause");
	await env.refresh();
	const banner = await bannerView.waitForFrame((text) =>
		text.includes("[Resume]"),
	);
	assert.ok(banner.includes("OCPT Paused"), banner);
	assert.ok(banner.includes("[Inspect]"), banner);

	// Long multi-line notice opens styled rich dialog
	env.emitNotice({
		sessionID: "s",
		title: "Task overview",
		text: "In progress · Deep\n✓ Step 1\n○ Step 2",
	});
	const renderDialog = env.getDialog();
	assert.equal(typeof renderDialog, "function");
	const dlgView = await testRender(renderDialog, { width: 60, height: 14 });
	t.after(() => dlgView.renderer.destroy());
	await dlgView.renderOnce();
	const dlgFrame = dlgView.captureCharFrame();
	assert.ok(dlgFrame.includes("OCPT · Task overview"), dlgFrame);
	assert.ok(dlgFrame.includes("[Open Mission Control]"), dlgFrame);
});

test("Scenario H: Mission Control Overview, Brain detail popup with confirmed forget, keyboard shortcuts, and narrow widths", async (t) => {
	const f = await fixture(t);
	await f.cmd("start Harden retry timeout path");
	await f.call({
		action: "update",
		data: JSON.stringify({
			plan: [
				{ label: "Inspect timeout handler", depends: [], risk: "high" },
				{ label: "Patch retry loop", depends: [0], risk: "medium" },
			],
			done: 0,
		}),
	});
	const mem = await f.r.brain.add({
		category: "decision",
		title: "Reuse idempotency key on retries",
		content: "Never generate a new key on timeout retry",
		tags: ["payment", "retry"],
		evidence: [
			{
				type: "file",
				reference: "src/payment/retry.ts",
				provenance: "file",
				observedAt: new Date().toISOString(),
			},
		],
		status: "verified",
	});

	let confirmReply = false;
	const confirms = [];
	const inspectLoaded = Promise.withResolvers();
	const rawInspect = f.rpc.inspect;
	f.rpc.inspect = (args) =>
		rawInspect(args).then((res) => {
			inspectLoaded.resolve(res);
			return res;
		});

	const env = await mountAll(t, f);
	env.ctx.ui.dialog.confirm = async (opts) => {
		confirms.push(opts);
		return confirmReply;
	};
	env.ctx.ui.panel.open("ocpt");

	// Keyboard shortcuts layer has 1-6 panel bindings active when panel is open
	const commands = env.keymapLayers[0]().commands;
	const brainKey = commands.find((c) => c.id === "ocpt.panel.tab.brain");
	const overviewKey = commands.find((c) => c.id === "ocpt.panel.tab.overview");
	assert.equal(brainKey?.bind, "3");
	assert.equal(brainKey?.enabled(), true);
	assert.equal(overviewKey?.bind, "1");

	// Narrow 52-col panel renders cleanly without crashing
	const view = await testRender(
		() =>
			env.slots.get("session.panel").render({
				name: "ocpt",
				sessionID: "s",
				width: 52,
				presentation: "panel",
				focused: true,
				focus: () => {},
				close: () => env.ctx.ui.panel.close(),
				toggleFullscreen: () => {},
			}),
		{ width: 52, height: 22 },
	);
	t.after(() => view.renderer.destroy());

	await inspectLoaded.promise;
	await view.waitForFrame((text) => text.includes("Inspect timeout handler"));

	// Switch to Overview via keyboard command "1"
	overviewKey.run();
	const ovFrame = await view.waitForFrame((text) =>
		text.includes("Next Action"),
	);
	assert.ok(ovFrame.includes("Harden retry timeout path"), ovFrame);

	// Switch to Brain via keyboard command "3" and click memory to open detail popup
	brainKey.run();
	const brainFrame = await view.waitForFrame((text) =>
		text.includes("Reuse idempotency key"),
	);
	const memRow = brainFrame
		.split("\n")
		.findIndex((l) => l.includes("Reuse idempotency key"));
	assert.ok(memRow >= 0, brainFrame);
	await view.mockMouse.click(4, memRow);

	const popupRender = env.getDialog();
	assert.equal(typeof popupRender, "function");
	const popupView = await testRender(popupRender, { width: 64, height: 20 });
	t.after(() => popupView.renderer.destroy());
	await popupView.renderOnce();
	const popupFrame = popupView.captureCharFrame();
	assert.ok(popupFrame.includes("Evidence & Provenance"), popupFrame);
	assert.ok(popupFrame.includes("src/payment/retry.ts"), popupFrame);
	assert.ok(popupFrame.includes("[Forget Memory]"), popupFrame);

	// Click [Forget Memory] with confirm=false -> memory preserved!
	const forgetRow = popupFrame
		.split("\n")
		.findIndex((l) => l.includes("[Forget Memory]"));
	const forgetCol = popupFrame
		.split("\n")
		[forgetRow].indexOf("[Forget Memory]");
	await popupView.mockMouse.click(forgetCol + 2, forgetRow);
	await new Promise((r) => setTimeout(r, 30));
	assert.equal(confirms.length, 1);
	assert.ok(await f.r.brain.get(mem.memory.id));

	// Reopen and confirm=true -> memory forgotten!
	confirmReply = true;
	await view.mockMouse.click(4, memRow);
	const popupView2 = await testRender(env.getDialog(), {
		width: 64,
		height: 20,
	});
	t.after(() => popupView2.renderer.destroy());
	await popupView2.renderOnce();
	await popupView2.mockMouse.click(forgetCol + 2, forgetRow);
	await new Promise((r) => setTimeout(r, 60));
	assert.equal(confirms.length, 2);
	assert.equal(await f.r.brain.get(mem.memory.id), undefined);
});

test("Mission Control v2: Export, Attest button, Brain status filters, dispute resolution popup, and ? shortcuts", async (t) => {
	const f = await fixture(t);
	await f.cmd(
		'start {"objective":"Upgrade checkout ledger","criteria":["Ledger balances match"]}',
	);
	const m1 = await f.r.brain.add({
		category: "decision",
		title: "Use integer cents for ledger",
		content: "Always store monetary amounts in integer cents",
		evidence: [
			{
				type: "user",
				reference: "ADR-10",
				provenance: "user",
				observedAt: new Date().toISOString(),
			},
		],
		status: "verified",
	});
	await f.r.brain.add({
		category: "decision",
		title: "Avoid integer cents for ledger",
		content: "Never store monetary amounts in integer cents",
		evidence: [
			{
				type: "user",
				reference: "ADR-11",
				provenance: "user",
				observedAt: new Date().toISOString(),
			},
		],
		status: "verified",
	});

	const inspectLoaded = Promise.withResolvers();
	const rawInspect = f.rpc.inspect;
	f.rpc.inspect = (args) =>
		rawInspect(args).then((res) => {
			inspectLoaded.resolve(res);
			return res;
		});

	const env = await mountAll(t, f);
	env.ctx.ui.panel.open("ocpt");
	const commands = env.keymapLayers[0]().commands;
	const helpKey = commands.find((c) => c.id === "ocpt.panel.help");
	assert.equal(helpKey?.bind, "?");
	assert.equal(helpKey?.enabled(), true);

	const view = await testRender(
		() =>
			env.slots.get("session.panel").render({
				name: "ocpt",
				sessionID: "s",
				width: 78,
				presentation: "panel",
				focused: true,
				focus: () => {},
				close: () => env.ctx.ui.panel.close(),
				toggleFullscreen: () => {},
			}),
		{ width: 78, height: 24 },
	);
	t.after(() => view.renderer.destroy());

	await inspectLoaded.promise;
	// Plan tab shows [Attest…] on unverified criterion
	const planFrame = await view.waitForFrame((text) =>
		text.includes("[Attest…]"),
	);
	assert.ok(planFrame.includes("Ledger balances match"), planFrame);
	assert.ok(planFrame.includes("[?]"), planFrame);

	// Overview tab shows [Export]
	commands.find((c) => c.id === "ocpt.panel.tab.overview").run();
	const ovFrame = await view.waitForFrame((text) => text.includes("[Export]"));
	assert.ok(ovFrame.includes("Upgrade checkout ledger"), ovFrame);

	// Brain tab shows [+ Add], status filters, and disputed memory -> popup offers [Keep This (Resolve)]
	commands.find((c) => c.id === "ocpt.panel.tab.brain").run();
	const brainFrame = await view.waitForFrame(
		(text) =>
			text.includes("[+ Add]") &&
			text.includes("disputed") &&
			text.includes("Use integer cents for ledger"),
	);
	const row = brainFrame
		.split("\n")
		.findIndex((l) => l.includes("Use integer cents for ledger"));
	assert.ok(row >= 0, brainFrame);
	await view.mockMouse.click(4, row);
	const popupView = await testRender(env.getDialog(), {
		width: 70,
		height: 20,
	});
	t.after(() => popupView.renderer.destroy());
	await popupView.renderOnce();
	const popupFrame = popupView.captureCharFrame();
	assert.ok(popupFrame.includes("[Keep This (Resolve)]"), popupFrame);
	assert.ok(popupFrame.includes(m1.memory.id), popupFrame);

	// ? shortcut opens shortcuts reference modal
	helpKey.run();
	const helpView = await testRender(env.getDialog(), { width: 70, height: 20 });
	t.after(() => helpView.renderer.destroy());
	await helpView.renderOnce();
	assert.ok(
		helpView.captureCharFrame().includes("Shortcuts & Quick Reference"),
	);
});
