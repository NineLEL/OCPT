import { z } from "zod";
export const guide =
	"Map changed paths to suites via imports/callers. Analyze {changed:string[],suites:[{path,covers:string[],runs?:boolean[]}]} (same revision/environment runs only). Run highest-impact tests first with host tools. Reproduce before the fix and rerun afterward; widen only for shared dependencies or unexplained failures.";
export function analyze(data: unknown) {
	const { changed, suites } = z
		.object({
			changed: z.array(z.string()),
			suites: z.array(
				z.object({
					path: z.string(),
					covers: z.array(z.string()),
					runs: z.array(z.boolean()).default([]),
				}),
			),
		})
		.parse(data);
	const ranked = suites
		.map((s) => ({
			path: s.path,
			matches: changed.filter((c) => s.covers.includes(c)),
			mixedResults: new Set(s.runs).size > 1,
			lastPassed: s.runs.at(-1),
		}))
		.sort((a, b) => b.matches.length - a.matches.length);
	return {
		targeted: ranked.filter((x) => x.matches.length),
		possiblyFlaky: ranked.filter((x) => x.mixedResults).map((x) => x.path),
		gaps: changed
			.filter((c) => !suites.some((s) => s.covers.includes(c)))
			.map((c) => `Add a failing-before/passing-after boundary case for ${c}`),
	};
}
