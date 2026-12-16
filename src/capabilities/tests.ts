import { z } from "zod";
export const guide =
	"Map changed paths to suites via imports/callers. Analyze {changed:string[],suites:[{path,covers:string[],runs?:boolean[]}]} (same revision/environment runs only). Run highest-impact tests first with host tools. Reproduce before the fix and rerun afterward; widen only for shared dependencies or unexplained failures.";
function normalize(p: string) {
	return p.replaceAll("\\", "/").replace(/^\.\//, "").toLowerCase().trim();
}
function stem(p: string) {
	const base = normalize(p).split("/").pop() ?? "";
	return base
		.replace(/\.(?:test|spec)\.[a-z0-9]+$/i, "")
		.replace(/\.[a-z0-9]+$/i, "");
}
function coversPath(changedPath: string, coverEntry: string): boolean {
	const c = normalize(changedPath);
	const cov = normalize(coverEntry).replace(/\*+$/g, "");
	if (!c || !cov) return false;
	if (c === cov) return true;
	if (cov.endsWith("/") && c.startsWith(cov)) return true;
	if (c.startsWith(`${cov}/`)) return true;
	const cStem = stem(c);
	const covStem = stem(cov);
	return Boolean(
		!cov.includes("/") &&
			cStem &&
			covStem &&
			cStem.length >= 3 &&
			cStem === covStem,
	);
}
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
			matches: changed.filter((c) =>
				s.covers.some((cov) => coversPath(c, cov)),
			),
			mixedResults: new Set(s.runs).size > 1,
			lastPassed: s.runs.at(-1),
		}))
		.sort((a, b) => b.matches.length - a.matches.length);
	return {
		targeted: ranked.filter((x) => x.matches.length),
		possiblyFlaky: ranked.filter((x) => x.mixedResults).map((x) => x.path),
		gaps: changed
			.filter(
				(c) => !suites.some((s) => s.covers.some((cov) => coversPath(c, cov))),
			)
			.map((c) => `Add a failing-before/passing-after boundary case for ${c}`),
	};
}
