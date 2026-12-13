import { z } from "zod";
export const guide =
	"Inspect local git status --short, worktree list and branch -vv. Analyze {status:string,work?:[{owner,files:string[],depends?:string[]}]}. Group related edits and tests, resolve ownership and dependencies before parallel work. Only coordinate agents if requested and available. No mutation or publication.";
export function analyze(data: unknown) {
	const { status, work } = z
		.object({
			status: z.string(),
			work: z
				.array(
					z.object({
						owner: z.string(),
						files: z.array(z.string()),
						depends: z.array(z.string()).default([]),
					}),
				)
				.default([]),
		})
		.parse(data);
	const lines = status
		.split(/\r?\n/)
		.filter((x) => x.length > 3 && !x.startsWith("##"));
	const owners = new Map<string, Set<string>>();
	for (const item of work)
		for (const path of item.files) {
			if (!owners.has(path)) owners.set(path, new Set());
			owners.get(path)?.add(item.owner);
		}
	const boundaries = new Map<string, string[]>();
	for (const row of lines) {
		const file = row.slice(3),
			group = file.includes("/") ? (file.split("/")[0] ?? ".") : ".";
		boundaries.set(group, [...(boundaries.get(group) ?? []), file]);
	}
	return {
		unfinished: lines,
		conflicts: lines.filter((x) => /^(UU|AA|DD|AU|UA|DU|UD) /.test(x)),
		overlap: [...owners]
			.filter(([, v]) => v.size > 1)
			.map(([file, v]) => ({ file, owners: [...v] })),
		blocked: work.filter((w) => w.depends.length),
		candidateGroups: Object.fromEntries(boundaries),
	};
}
