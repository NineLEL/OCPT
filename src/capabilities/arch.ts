import { z } from "zod";
export const guide =
	"Use scoped structural tools first. Compare observed edges to approved boundaries and a baseline. Analyze {edges:[[from,to]], baseline?:pairs, forbidden?:pairs, owners?:{module:responsibility}, changed?:string[], limit?:number}. Report evidence, fan-in/fan-out instability, and transitive impact before refactors.";
const pairs = z.array(z.tuple([z.string(), z.string()])).max(1500);
export function analyze(data: unknown) {
	const { edges, forbidden, baseline, owners, changed, limit } = z
		.object({
			edges: pairs,
			forbidden: pairs.default([]),
			baseline: pairs.optional(),
			owners: z.record(z.string(), z.string()).default({}),
			changed: z.array(z.string()).max(200).optional(),
			limit: z.int().positive().default(6),
		})
		.parse(data);
	const graph = new Map<string, Set<string>>();
	const reverse = new Map<string, Set<string>>();
	const nodes = new Set<string>();
	for (const [a, b] of edges) {
		nodes.add(a);
		nodes.add(b);
		if (!graph.has(a)) graph.set(a, new Set());
		graph.get(a)?.add(b);
		if (!reverse.has(b)) reverse.set(b, new Set());
		reverse.get(b)?.add(a);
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
	const hubs = [...nodes]
		.map((module) => {
			const fanOut = graph.get(module)?.size ?? 0;
			const fanIn = reverse.get(module)?.size ?? 0;
			const total = fanIn + fanOut;
			return {
				module,
				fanIn,
				fanOut,
				instability: total ? Number((fanOut / total).toFixed(2)) : 0,
			};
		})
		.filter((m) => m.fanIn >= limit || m.fanOut > limit)
		.sort((a, b) => b.fanIn + b.fanOut - (a.fanIn + a.fanOut));
	let impacted: string[] | undefined;
	if (changed?.length) {
		const seen = new Set<string>(changed);
		const queue = [...changed];
		while (queue.length) {
			const cur = queue.shift();
			if (!cur) continue;
			for (const parent of reverse.get(cur) ?? []) {
				if (!seen.has(parent)) {
					seen.add(parent);
					queue.push(parent);
				}
			}
		}
		for (const c of changed) seen.delete(c);
		impacted = [...seen].sort();
	}
	return {
		cycles: cycles.slice(0, 20),
		violations: forbidden.filter(([a, b]) => graph.get(a)?.has(b)),
		coupling: [...graph]
			.filter(([, v]) => v.size > limit)
			.map(([module, v]) => ({ module, fanOut: v.size })),
		hubs: hubs.slice(0, 15),
		...(impacted ? { impacted } : {}),
		sharedResponsibilities: [...roles].filter(([, v]) => v.length > 1),
		added: baseline && diff(edges, baseline),
		removed: baseline && diff(baseline, edges),
	};
}
