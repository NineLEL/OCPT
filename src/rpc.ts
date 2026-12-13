import { Rpc } from "@opencode/plugin/rpc";
export const channel = Rpc.define({
	id: "ocpt",
	methods: {},
	events: {
		notice: {
			schema: {
				type: "object",
				properties: { sessionID: { type: "string" }, text: { type: "string" } },
				required: ["sessionID", "text"],
				additionalProperties: false,
			},
		},
	},
});
