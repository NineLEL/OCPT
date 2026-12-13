import { z } from "zod";
import type { Options } from "./config.js";

const count = z.int().nonnegative();
const sample = z.strictObject({
	input: count,
	output: count,
	read: count,
	write: count,
	cost: z.number().nonnegative().nullable(),
});
type Sample = z.infer<typeof sample>;
export type UsageStep = Sample;
export const usageSchema = z.strictObject({
	steps: count,
	input: count,
	output: count,
	read: count,
	write: count,
	cost: z.number().nonnegative(),
	priced: count,
	window: z.array(sample).max(12),
	sequence: count.nullable(),
});
type Usage = z.infer<typeof usageSchema>;
export function emptyUsage(): Usage {
	return {
		steps: 0,
		input: 0,
		output: 0,
		read: 0,
		write: 0,
		cost: 0,
		priced: 0,
		window: [],
		sequence: null,
	};
}
export function rate(s: Pick<Sample, "input" | "read" | "write">) {
	const total = s.input + s.read + s.write;
	return total ? (100 * s.read) / total : undefined;
}
export function rolling(u: Usage) {
	const totals = u.window.reduce(
		(sum, s) => ({
			input: sum.input + s.input,
			read: sum.read + s.read,
			write: sum.write + s.write,
		}),
		{ input: 0, read: 0, write: 0 },
	);
	return rate(totals);
}
export function cacheWarning(u: Usage, threshold: number) {
	const rows = u.window.slice(-3);
	return (
		rows.length === 3 &&
		rows.every(
			(s) => s.input + s.read + s.write >= 1024 && (rate(s) ?? 100) < threshold,
		)
	);
}
export function record(u: Usage, seq: number, row: Sample) {
	if (u.sequence !== null && seq <= u.sequence) return false;
	const s = sample.parse(row);
	u.sequence = seq;
	u.steps++;
	for (const k of ["input", "output", "read", "write"] as const) u[k] += s[k];
	if (s.cost !== null) {
		u.cost += s.cost;
		u.priced++;
	}
	u.window = [...u.window.slice(-11), s];
	return true;
}
export function budgetStop(u: Usage, settings: Options) {
	if (settings.maxUncachedInput && u.input >= settings.maxUncachedInput)
		return "Uncached input budget reached";
	if (settings.maxCostUSD && u.cost >= settings.maxCostUSD)
		return "Cost budget reached";
}
export function budgetLabel(u: Usage, settings: Options) {
	const labels = [];
	if (settings.maxUncachedInput)
		labels.push(`${u.input}/${settings.maxUncachedInput} uncached`);
	if (settings.maxCostUSD)
		labels.push(
			`${u.priced ? `$${u.cost.toFixed(4)}` : "?"}/$${settings.maxCostUSD}`,
		);
	return labels.join(" · ");
}
