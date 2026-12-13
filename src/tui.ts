import * as Plugin from "@opencode/plugin/tui/plugin";
import { channel } from "./rpc.js";
export default Plugin.define({
	id: "ocpt-universal",
	async setup(ctx) {
		const notices = ctx.client.rpc(channel).events.on("notice", (event) => {
			const route = ctx.ui.router.current();
			const { text, sessionID, title, error } = event.data as {
				sessionID: string;
				text: string;
				title?: string;
				error?: boolean;
			};
			if (route.type === "session" && route.sessionID !== sessionID) return;
			if (
				route.type !== "session" &&
				ctx.location?.directory !== event.location.directory
			)
				return;
			const heading = title ? `OCPT · ${title}` : "OCPT";
			if (text.length > 130 || text.includes("\n"))
				void ctx.ui.dialog.alert({ title: heading, message: text });
			else
				ctx.ui.toast.show({
					title: heading,
					message: text,
					variant: error ? "warning" : "info",
					duration: error ? 7000 : 4500,
				});
		});
		if (!ctx.ui.slot) return notices;
		try {
			const { sidebar } = await import("./sidebar.js");
			const remove = ctx.ui.slot({
				prepend: "sidebar.content",
				render: (input) => sidebar(ctx, input),
			});
			return () => {
				remove();
				notices();
			};
		} catch {
			ctx.ui.toast.show({
				title: "OCPT",
				message: "Sidebar unavailable. Use /ocpt status.",
				variant: "warning",
			});
			return notices;
		}
	},
});
