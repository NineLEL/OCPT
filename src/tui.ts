import * as Plugin from "@opencode/plugin/tui/plugin";
import { channel } from "./rpc.js";

type NoticePayload = {
	sessionID: string;
	text: string;
	title?: string;
	error?: boolean;
};

export default Plugin.define({
	id: "ocpt-universal",
	async setup(ctx) {
		let showRichNotice:
			| ((opts: {
					title: string;
					message: string;
					error?: boolean;
					sessionID?: string;
			  }) => void)
			| undefined;

		const notices = ctx.client.rpc(channel).events.on("notice", (event) => {
			const route = ctx.ui?.router?.current?.();
			const { text, sessionID, title, error } = event.data as NoticePayload;
			if (route?.type === "session" && route.sessionID !== sessionID) return;
			if (
				route &&
				route.type !== "session" &&
				ctx.location?.directory !== event.location.directory
			)
				return;
			const heading = title ? `OCPT · ${title}` : "OCPT";
			if (text.length > 130 || text.includes("\n")) {
				if (showRichNotice) {
					showRichNotice({ title: heading, message: text, error, sessionID });
				} else {
					void ctx.ui?.dialog?.alert?.({ title: heading, message: text });
				}
			} else {
				ctx.ui?.toast?.show?.({
					title: heading,
					message: text,
					variant: error ? "warning" : "info",
					duration: error ? 7000 : 4500,
					sessionID,
				});
			}
		});

		if (!ctx.ui?.slot) return notices;

		try {
			const [
				{ createTuiStore },
				{ sidebar, sidebarFooter },
				{ composerAttentionBanner, promptFooterStatus },
				{ sessionPanel },
				{
					openModeDialog,
					openQuickMenu,
					openSpecialistsDialog,
					openStartDialog,
					showNoticeDialog,
					showShortcutsDialog,
				},
			] = await Promise.all([
				import("./tui-state.js"),
				import("./sidebar.js"),
				import("./status-bar.js"),
				import("./panel.js"),
				import("./dialogs.js"),
			]);

			const store = createTuiStore(ctx);
			showRichNotice = (opts) => showNoticeDialog(ctx, store, opts);

			const activeSessionID = () => {
				const route = ctx.ui?.router?.current?.();
				return route?.type === "session" ? route.sessionID : undefined;
			};

			// Register additional surfaces before sidebar.content so minimal single-slot
			// hosts or harnesses still observe sidebar.content as the primary claim.
			const disposers: Array<() => void> = [
				ctx.ui.slot({
					append: "session.panel",
					render: (input) => sessionPanel(ctx, input, store),
				}),
				ctx.ui.slot({
					append: "sidebar.footer",
					render: (input) => sidebarFooter(ctx, input, store),
				}),
				ctx.ui.slot({
					append: "prompt.footer.status",
					render: (input) => promptFooterStatus(ctx, input, store),
				}),
				ctx.ui.slot({
					append: "session.composer.top",
					render: (input) => composerAttentionBanner(ctx, input, store),
				}),
				ctx.ui.slot({
					prepend: "sidebar.content",
					render: (input) => sidebar(ctx, input, store),
				}),
			];

			if (ctx.keymap?.layer) {
				ctx.keymap.layer(() => ({
					mode: "global",
					commands: [
						{
							id: "ocpt.panel.toggle",
							title: "OCPT: Toggle Mission Control Panel",
							description:
								"Open or close the interactive OCPT Plan, Brain, Specialists & Telemetry panel",
							group: "OCPT",
							palette: true,
							suggested: true,
							enabled: () => Boolean(activeSessionID() && ctx.ui?.panel?.open),
							run: () => {
								store.togglePanel();
							},
						},
						{
							id: "ocpt.menu",
							title: "OCPT: Quick Actions…",
							description:
								"Start, pause, resume, verify, switch mode, or inspect OCPT state",
							group: "OCPT",
							palette: true,
							suggested: true,
							enabled: () =>
								Boolean(activeSessionID() && ctx.ui?.dialog?.select),
							run: async () => {
								const sid = activeSessionID();
								if (sid) await openQuickMenu(ctx, store, sid);
							},
						},
						{
							id: "ocpt.start",
							title: "OCPT: Start New Objective…",
							description: "Start a persistent OCPT objective in this session",
							group: "OCPT",
							palette: true,
							enabled: () =>
								Boolean(activeSessionID() && ctx.ui?.dialog?.prompt),
							run: async () => {
								const sid = activeSessionID();
								if (sid) await openStartDialog(ctx, store, sid);
							},
						},
						{
							id: "ocpt.toggle_pause",
							title: "OCPT: Pause or Resume Objective",
							description:
								"Toggle between paused and active state for the current OCPT task",
							group: "OCPT",
							palette: true,
							enabled: () => Boolean(activeSessionID()),
							run: async () => {
								const sid = activeSessionID();
								if (!sid) return;
								const sub = store.subscribeCard(sid, store.directoryFor(sid));
								await sub.refresh();
								const t = sub.card()?.task;
								sub.release();
								if (t?.canPause) await store.runAction(sid, "pause");
								else if (t?.canResume) await store.runAction(sid, "resume");
								else store.openPanel("plan");
							},
						},
						{
							id: "ocpt.mode",
							title: "OCPT: Switch Execution Mode…",
							description: "Switch between deep, balanced, and maximum modes",
							group: "OCPT",
							palette: true,
							enabled: () =>
								Boolean(activeSessionID() && ctx.ui?.dialog?.select),
							run: async () => {
								const sid = activeSessionID();
								if (sid) await openModeDialog(ctx, store, sid);
							},
						},
						{
							id: "ocpt.specialists",
							title: "OCPT: Manage Specialists…",
							description:
								"Enable, disable, or toggle auto-routing for OCPT specialists",
							group: "OCPT",
							palette: true,
							enabled: () =>
								Boolean(activeSessionID() && ctx.ui?.dialog?.select),
							run: async () => {
								const sid = activeSessionID();
								if (sid) await openSpecialistsDialog(ctx, store, sid);
							},
						},
						{
							id: "ocpt.panel.tab.overview",
							title: "Mission Control: Overview Tab",
							group: "OCPT Panel",
							bind: "1",
							enabled: () => ctx.ui?.panel?.current?.()?.name === "ocpt",
							run: () => store.setPanelTab("overview"),
						},
						{
							id: "ocpt.panel.tab.plan",
							title: "Mission Control: Plan Tab",
							group: "OCPT Panel",
							bind: "2",
							enabled: () => ctx.ui?.panel?.current?.()?.name === "ocpt",
							run: () => store.setPanelTab("plan"),
						},
						{
							id: "ocpt.panel.tab.brain",
							title: "Mission Control: Brain Tab",
							group: "OCPT Panel",
							bind: "3",
							enabled: () => ctx.ui?.panel?.current?.()?.name === "ocpt",
							run: () => store.setPanelTab("brain"),
						},
						{
							id: "ocpt.panel.tab.specialists",
							title: "Mission Control: Specialists Tab",
							group: "OCPT Panel",
							bind: "4",
							enabled: () => ctx.ui?.panel?.current?.()?.name === "ocpt",
							run: () => store.setPanelTab("specialists"),
						},
						{
							id: "ocpt.panel.tab.telemetry",
							title: "Mission Control: Telemetry Tab",
							group: "OCPT Panel",
							bind: "5",
							enabled: () => ctx.ui?.panel?.current?.()?.name === "ocpt",
							run: () => store.setPanelTab("telemetry"),
						},
						{
							id: "ocpt.panel.tab.history",
							title: "Mission Control: History Tab",
							group: "OCPT Panel",
							bind: "6",
							enabled: () => ctx.ui?.panel?.current?.()?.name === "ocpt",
							run: () => store.setPanelTab("history"),
						},
						{
							id: "ocpt.panel.help",
							title: "Mission Control: Shortcuts Guide",
							group: "OCPT Panel",
							bind: "?",
							enabled: () => ctx.ui?.panel?.current?.()?.name === "ocpt",
							run: () => showShortcutsDialog(ctx),
						},
					],
				}));
			}

			return () => {
				for (const dispose of disposers) dispose();
				store.dispose();
				notices();
			};
		} catch {
			ctx.ui?.toast?.show?.({
				title: "OCPT",
				message: "Sidebar unavailable. Use /ocpt status.",
				variant: "warning",
			});
			return notices;
		}
	},
});
