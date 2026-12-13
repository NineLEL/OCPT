import { z } from "zod";
export const guide =
	"Use scoped structural tools first. Compare observed edges to approved boundaries and a baseline. Analyze {edges:[[from,to]], baseline?:pairs, forbidden?:pairs, owners?:{module:responsibility}, limit?:number}. Report evidence and impact before refactors.";
const pairs = z.array(z.tuple([z.string(), z.string()])).max(1500);
export function analyze(data: unknown) {
	const { edges, forbidden, baseline, owners, limit } = z
		.object({
			edges: pairs,
			forbidden: pairs.default([]),
			baseline: pairs.optional(),
			owners: z.record(z.string(), z.string()).default({}),
			limit: z.int().positive().default(6),
		})
		.parse(data);
	const graph = new Map<string, Set<string>>();
	for (const [a, b] of edges) {
		if (!graph.has(a)) graph.set(a, new Set());
		graph.get(a)?.add(b);
	}
	const visited = new Set<string>(),
		stack: string[] = [],
		cycles: string[][] = [];
	function visit(node: string) {
		const i = stack.indexOf(node);
		if (i >= 0) {
			cycles.push([...stack.slice(i), node]);
			return;
		}
		if (visited.has(node)) return;
		visited.add(node);
		stack.push(node);
		for (const dep of graph.get(node) ?? []) visit(dep);
		stack.pop();
	}
	for (const node of graph.keys()) visit(node);
	const roles = new Map<string, string[]>();
	for (const [module, role] of Object.entries(owners))
		roles.set(role, [...(roles.get(role) ?? []), module]);
	const diff = (a: typeof edges, b: typeof edges) =>
		a.filter(([x, y]) => !b.some(([u, v]) => x === u && y === v));
	return {
		cycles: cycles.slice(0, 20),
		violations: forbidden.filter(([a, b]) => graph.get(a)?.has(b)),
		coupling: [...graph]
			.filter(([, v]) => v.size > limit)
			.map(([module, v]) => ({ module, fanOut: v.size })),
		sharedResponsibilities: [...roles].filter(([, v]) => v.length > 1),
		added: baseline && diff(edges, baseline),
		removed: baseline && diff(baseline, edges),
	};
}
