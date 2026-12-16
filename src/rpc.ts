import { Rpc } from "@opencode/plugin/rpc";
import { z } from "zod";

const session = z.strictObject({ sessionID: z.string().min(1) });
const card = z.strictObject({
	active: z.array(z.string()),
	task: z
		.strictObject({
			label: z.string(),
			tone: z.enum(["success", "warning", "info", "error"]),
			objective: z.string(),
			mode: z.string(),
			phase: z.string(),
			done: z.number(),
			steps: z.number(),
			verified: z.number(),
			criteria: z.number(),
			cycle: z.number(),
			limit: z.number(),
			focus: z.string(),
			hint: z.string(),
			sections: z.number(),
			strategy: z.number(),
			recent: z.number().optional(),
			cost: z.number().optional(),
			cacheLow: z.boolean().optional(),
			budget: z.string().optional(),
			complexity: z.string().optional(),
			cognitivePhase: z.string().optional(),
			hypotheses: z.number().optional(),
			confirmedHypotheses: z.number().optional(),
			memories: z.number().optional(),
			delegations: z.number().optional(),
		})
		.nullable(),
});
export type Card = z.infer<typeof card>;
export const channel = Rpc.define({
	id: "ocpt",
	methods: { sidebar: { input: session, output: card } },
	events: {
		changed: { schema: session },
		notice: {
			schema: {
				type: "object",
				properties: {
					sessionID: { type: "string" },
					text: { type: "string" },
					title: { type: "string" },
					error: { type: "boolean" },
				},
				required: ["sessionID", "text"],
				additionalProperties: false,
			},
		},
	},
});
