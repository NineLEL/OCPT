import { z } from "zod";
export const guide =
	"Read-only. Use local git diff (worktree), diff --cached, show <commit> or diff <base>...HEAD as requested. Inspect changed callers and failure paths. Analyze {diff:string,previous?:string[]} with unified diff and prior finding IDs. Verify each candidate in context; an absent match alone does not prove a fix. Report path:line, confidence and regression checks. No edits.";
const rules = [
	{
		pattern: /\b(?:if|while)\s*\(\s*[\w.]+\s*=\s*[^=>]/,
		issue: "assignment in condition",
		severity: "high",
		confidence: "medium",
	},
	{
		pattern: /\.forEach\(\s*async\b/,
		issue: "iteration does not await callbacks",
		severity: "high",
		confidence: "high",
	},
	{
		pattern: /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/,
		issue: "swallowed error",
		severity: "medium",
		confidence: "medium",
	},
	{
		pattern: /\?.*\?.*:/,
		issue: "nested condition; inspect clarity",
		severity: "low",
		confidence: "low",
	},
];
export function analyze(data: unknown) {
	const { diff, previous } = z
		.object({
			diff: z.string().max(150000),
			previous: z.array(z.string()).default([]),
		})
		.parse(data);
	const findings: Array<{
		id: string;
		file: string;
		line: number;
		rank: number;
		issue: string;
		severity: string;
		confidence: string;
	}> = [];
	let file = "",
		line = 0;
	for (const row of diff.split(/\r?\n/)) {
		if (row.startsWith("+++ ")) {
			file = row.slice(4).replace(/^b\//, "");
			continue;
		}
		const start = row.match(/^@@ .*?\+(\d+)/);
		if (start) {
			line = Number(start[1]);
			continue;
		}
		if (row.startsWith("+"))
			for (const [rank, rule] of rules.entries())
				if (rule.pattern.test(row))
					findings.push({
						id: `${file}:${line}:${rank}`,
						file,
						line,
						rank,
						issue: rule.issue,
						severity: rule.severity,
						confidence: rule.confidence,
					});
		if (/^[+ ]/.test(row)) line++;
	}
	return {
		findings: findings.sort((a, b) => a.rank - b.rank),
		recheck: previous.map((id) => ({
			id,
			match: findings.some((f) => f.id === id)
				? "still present"
				: "inspect moved lines and rerun regression test",
		})),
	};
}
