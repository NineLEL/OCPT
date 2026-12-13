import type { Metrics } from "../observe.js";
import type { Task } from "../state.js";
export const guide =
	"Analyze {} for local observed session metrics. Distinguish repeated calls from confirmed waste; recommend one targeted improvement. Never estimate missing usage.";
export function analyze(_: unknown, m: Metrics, t?: Task) {
	m.change(m.phase);
	return {
		tools: Object.fromEntries(m.calls),
		repeatedInputs: m.repeats,
		threeIdenticalCalls: m.loops,
		toolErrors: m.failures,
		phaseWallMs: Object.fromEntries(m.times),
		usage: m.usage ?? "unavailable",
		cycles: t?.cycles,
		verified: t?.evidence.length,
		criteria: t?.criteria.length,
	};
}
