import * as Plugin from "@opencode/plugin/tui/plugin";
import { channel } from "./rpc.js";
export default Plugin.define({
	id: "ocpt-universal",
	setup(ctx) {
		return ctx.client.rpc(channel).events.on("notice", (event) => {
			const route = ctx.ui.router.current();
			const { text, sessionID } = event.data as {
				sessionID: string;
				text: string;
			};
			if (route.type === "session" && route.sessionID !== sessionID) return;
			if (
				route.type !== "session" &&
				ctx.location?.directory !== event.location.directory
			)
				return;
			if (text.length > 130)
				void ctx.ui.dialog.alert({ title: "OCPT", message: text });
			else ctx.ui.toast.show({ title: "OCPT", message: text, duration: 6000 });
		});
	},
});
