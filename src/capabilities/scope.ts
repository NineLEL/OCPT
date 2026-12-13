import type { Metrics } from "../observe.js";
import type { Task } from "../state.js";
import { rolling, rate } from "../usage.js";
export const guide =
	"Analyze {} for local observed session metrics. Distinguish repeated calls from confirmed waste; recommend one targeted improvement. Never estimate missing usage.";
export function analyze(_: unknown, m: Metrics, t?: Task) {
	m.change(m.phase);
	return {
		tools: Object.fromEntries(m.calls),
		toolMs: Object.fromEntries(m.toolMs),
		repeatedReads: m.repeatedReads,
		repeatedSearches: m.repeatedSearches,
		objective: t?.usage.steps
			? {
					steps: t.usage.steps,
					uncached: t.usage.input,
					output: t.usage.output,
					cacheRead: t.usage.read,
					cacheWrite: t.usage.write,
					cost: t.usage.priced ? t.usage.cost : undefined,
					pricedSteps: t.usage.priced,
					rollingCache: rolling(t.usage),
					history: t.usage.window.map(rate),
				}
			: undefined,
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
