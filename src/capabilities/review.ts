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
	{
		pattern: /\b(?:eval\s*\(|new\s+Function\s*\()/,
		issue: "dynamic code evaluation; verify input trust boundary",
		severity: "high",
		confidence: "high",
	},
	{
		pattern: /\b(?:exec|execSync)\s*\(\s*`[^`]*\$\{/,
		issue: "interpolated shell command; prefer parameterized execFile/spawn",
		severity: "high",
		confidence: "high",
	},
	{
		pattern: /\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{/i,
		issue: "interpolated SQL query; verify parameterization",
		severity: "high",
		confidence: "medium",
	},
	{
		pattern:
			/(?:api[_-]?key|secret|token|password)\s*[:=]\s*["'][A-Za-z0-9_\-/.+=]{16,}["']/i,
		issue: "potential hardcoded credential or secret literal",
		severity: "high",
		confidence: "medium",
	},
	{
		pattern: /\b(?:it|test|describe)\.only\s*\(/,
		issue: "focused test marker (.only) may skip the rest of the suite",
		severity: "medium",
		confidence: "high",
	},
	{
		pattern: /^\+\s*debugger\b/,
		issue: "leftover debugger statement",
		severity: "medium",
		confidence: "high",
	},
	{
		pattern: /@ts-(?:ignore|nocheck)\b|\bas\s+any\b/,
		issue: "type safety bypass; confirm necessity and add narrow guard",
		severity: "low",
		confidence: "medium",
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
		line = 0,
		addedLines = 0;
	const changedFiles = new Set<string>();
	for (const row of diff.split(/\r?\n/)) {
		if (row.startsWith("+++ ")) {
			file = row.slice(4).replace(/^b\//, "");
			if (file && file !== "/dev/null") changedFiles.add(file);
			continue;
		}
		const start = row.match(/^@@ .*?\+(\d+)/);
		if (start) {
			line = Number(start[1]);
			continue;
		}
		if (row.startsWith("+") && !row.startsWith("+++")) {
			addedLines++;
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
		}
		if (/^[+ ]/.test(row)) line++;
	}
	const isTestFile = (p: string) =>
		/(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[a-z0-9]+$/i.test(p);
	const isSourceFile = (p: string) =>
		/\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|cs)$/i.test(p) && !isTestFile(p);
	const hasAnyTestChange = [...changedFiles].some(isTestFile);
	const sourceWithoutTests = hasAnyTestChange
		? []
		: [...changedFiles].filter(isSourceFile);
	return {
		findings: findings.sort((a, b) => a.rank - b.rank),
		summary: {
			filesChanged: changedFiles.size,
			addedLines,
			sourceWithoutTests,
		},
		recheck: previous.map((id) => ({
			id,
			match: findings.some((f) => f.id === id)
				? "still present"
				: "inspect moved lines and rerun regression test",
		})),
	};
}
