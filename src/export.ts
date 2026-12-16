import { open, realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";
import {
	type AddMemoryInput,
	memoryCategory,
	memoryEvidenceSchema,
	type ProjectMemory,
} from "./brain.js";
import type { Options } from "./config.js";
import { detectConflicts, synthesizeDelegations } from "./delegation.js";
import { IntakeError } from "./intake.js";
import { labels, line } from "./presentation.js";
import type { Runtime } from "./runtime.js";
import { hasSensitiveContent } from "./safety.js";
import type { Task } from "./state.js";
import { rolling } from "./usage.js";

const MAX_EXPORT_BYTES = 512 * 1024;

function cleanLine(text: string, max = 240): string {
	const safe = line(text, max);
	return hasSensitiveContent(safe) ? "[redacted]" : safe;
}

/**
 * Deterministic Markdown handoff / PR summary generated directly from verified task state.
 * Performs zero LLM calls and never exposes raw tool output or credentials.
 */
export function formatTaskReport(task: Task, settings: Options): string {
	const doneSteps = task.plan.filter((s) => s.done).length;
	const verifiedCount = task.evidence.filter(
		(e) => (e.status ?? "verified") === "verified",
	).length;
	const staleCount = task.evidence.filter((e) => e.status === "stale").length;
	const out: string[] = [
		`# OCPT Task Report · ${cleanLine(task.objective, 160)}`,
		"",
		`- **Status:** ${labels[task.status]} (\`${task.status}\`)`,
		`- **Mode:** \`${task.mode}\`${task.cognitive ? ` · **Complexity:** \`${task.cognitive.complexity.level}\` · **Cognitive Phase:** \`${task.cognitive.phase}\`` : ""}`,
		`- **Progress:** ${doneSteps}/${task.plan.length} milestones · ${verifiedCount}/${task.criteria.length} criteria verified${staleCount ? ` (${staleCount} stale)` : ""}`,
		`- **Task ID:** \`${task.id}\``,
		`- **Created:** ${new Date(task.created).toISOString()} · **Updated:** ${new Date(task.updated).toISOString()}`,
	];

	if (task.description && task.description !== task.objective) {
		out.push("", "## Scope", "", cleanLine(task.description, 400));
	}
	if (task.spec) {
		out.push(
			"",
			`- **Specification:** \`${task.spec.kind}\`${task.spec.source ? ` (${cleanLine(task.spec.source, 120)})` : ""} · ${task.spec.sections.length} section(s)${task.spec.changed ? " · **CHANGED**" : ""}`,
		);
	}
	if (task.constraints.length) {
		out.push(
			"",
			"## Constraints",
			"",
			...task.constraints.map((c) => `- ${cleanLine(c, 220)}`),
		);
	}
	if (task.exclusions.length) {
		out.push(
			"",
			"## Exclusions",
			"",
			...task.exclusions.map((e) => `- ${cleanLine(e, 220)}`),
		);
	}

	out.push("", "## Milestones", "");
	if (task.plan.length) {
		for (let i = 0; i < task.plan.length; i++) {
			const step = task.plan[i];
			if (!step) continue;
			const deps = step.depends.length
				? ` _(depends: ${step.depends.join(", ")})_`
				: "";
			out.push(
				`- [${step.done ? "x" : " "}] **${i}.** ${cleanLine(step.label, 180)} \`[${step.risk}]\`${deps}`,
			);
		}
	} else {
		out.push("_No explicit milestones recorded._");
	}

	out.push("", "## Verification Evidence", "");
	for (let i = 0; i < task.criteria.length; i++) {
		const criterion = task.criteria[i] ?? "";
		const ev = task.evidence.find((e) => e.criterion === i);
		const st = ev ? (ev.status ?? "verified") : "pending";
		const mark = st === "verified" ? "✓" : st === "stale" ? "▲" : "○";
		const label =
			criterion === task.objective
				? "Verify the objective"
				: cleanLine(criterion, 200);
		out.push(`- **${mark} [${i}]** ${label} — \`${st}\``);
		if (ev) {
			const proofInfo = ev.receipt
				? `${ev.receipt.check ?? "check"} via \`${ev.receipt.tool}\`${ev.scope?.length ? ` (scope: ${ev.scope.join(", ")})` : ""}`
				: "manual user attestation";
			out.push(
				`  - _Evidence:_ ${cleanLine(ev.summary, 220)} (${proofInfo}, ${new Date(ev.at).toISOString()})`,
			);
			if (ev.staleReason) {
				out.push(`  - _Stale reason:_ ${cleanLine(ev.staleReason, 180)}`);
			}
		}
	}

	const structuredDecisions = task.cognitive?.decisions ?? [];
	if (structuredDecisions.length || task.decisions.length) {
		out.push("", "## Key Decisions", "");
		if (structuredDecisions.length) {
			for (const d of structuredDecisions) {
				out.push(
					`- **${d.id}** \`[${d.status ?? "active"}]\`: ${cleanLine(d.choice, 200)}`,
				);
				if (d.rationale)
					out.push(`  - _Rationale:_ ${cleanLine(d.rationale, 240)}`);
				if (d.alternatives.length)
					out.push(
						`  - _Alternatives:_ ${d.alternatives.map((a) => cleanLine(a, 80)).join("; ")}`,
					);
			}
		} else {
			for (const d of task.decisions) {
				out.push(`- ${cleanLine(d, 220)}`);
			}
		}
	}

	const rejected = (task.cognitive?.hypotheses ?? []).filter(
		(h) => h.status === "rejected",
	);
	if (rejected.length) {
		out.push("", "## Rejected Approaches", "");
		for (const h of rejected) {
			out.push(
				`- **${h.id}:** ${cleanLine(h.claim, 200)}${h.rejectionReason ? ` — _${cleanLine(h.rejectionReason, 180)}_` : ""}`,
			);
		}
	}

	if (task.delegations.length) {
		const syn = synthesizeDelegations(task.delegations);
		const conflicts = detectConflicts(task.delegations);
		out.push("", "## Specialist Delegation Summary", "");
		out.push(
			`- **Completed:** ${syn.completed} · **Failed:** ${syn.failed} · **Running:** ${syn.running}${syn.interrupted ? ` · **Interrupted:** ${syn.interrupted}` : ""}`,
		);
		for (const d of task.delegations) {
			const eq = d.result?.evidenceQuality
				? ` · evidence: ${d.result.evidenceQuality}`
				: "";
			out.push(
				`- **${d.task.role}** (\`${d.task.id}\`, \`${d.status}\`${eq}): ${cleanLine(d.result?.summary ?? d.task.objective, 200)}`,
			);
		}
		const openConflicts = conflicts.filter((c) => !c.resolved);
		if (openConflicts.length) {
			out.push(
				"",
				"### Unresolved Specialist Conflicts",
				...openConflicts.map(
					(c) =>
						`- \`[${c.severity}]\` ${c.roles.join(" vs ")}: ${cleanLine(c.reason, 200)}`,
				),
			);
		}
	}

	if (task.blockers.length) {
		out.push(
			"",
			"## Current Blockers",
			"",
			...task.blockers.map((b) => `- ${cleanLine(b, 220)}`),
		);
	}

	const u = task.usage;
	const recentCache = rolling(u);
	out.push("", "## AgentScope Telemetry", "");
	out.push(
		`- **Continuations:** ${task.cycles}/${settings.maxCycles ?? (task.mode === "maximum" ? 10 : task.mode === "balanced" ? 3 : 6)} · **Strategy changes:** ${task.strategy.changes}`,
	);
	if (u.steps > 0) {
		out.push(
			`- **Model steps:** ${u.steps} · **Uncached input:** ${u.input.toLocaleString("en-US")} · **Cached read:** ${u.read.toLocaleString("en-US")} · **Output:** ${u.output.toLocaleString("en-US")}`,
		);
		out.push(
			`- **Rolling cache:** ${recentCache === undefined ? "unavailable" : `${recentCache.toFixed(1)}%`} · **Cost:** ${u.priced ? `$${u.cost.toFixed(5)} (${u.priced}/${u.steps} priced)` : "unavailable"}`,
		);
	} else {
		out.push("- _No step telemetry recorded yet._");
	}

	return out.join("\n");
}

/**
 * Format Project Brain memories into a clean, git-friendly Markdown document.
 */
export function formatBrainMarkdown(
	memories: ProjectMemory[],
	includeAll = false,
): string {
	const selected = memories
		.filter((m) => includeAll || m.status !== "rejected")
		.toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
	if (!selected.length) {
		return "# Project Brain Export\n\n_No exportable memories found._\n";
	}
	const byCat = new Map<string, ProjectMemory[]>();
	for (const m of selected) {
		const list = byCat.get(m.category) ?? [];
		list.push(m);
		byCat.set(m.category, list);
	}
	const out: string[] = [
		"# OCPT Project Brain Export",
		"",
		`_Exported ${selected.length} memor${selected.length === 1 ? "y" : "ies"} on ${new Date().toISOString()}_`,
	];
	for (const [cat, items] of byCat) {
		out.push("", `## ${cat}`, "");
		for (const m of items) {
			out.push(
				`### ${cleanLine(m.title, 120)} \`[${m.status} · ${Math.round(m.confidence * 100)}%]\``,
			);
			out.push("", cleanLine(m.content, 600));
			const meta: string[] = [`ID: \`${m.id}\``];
			if (m.outcome && m.outcome !== "fact")
				meta.push(`Outcome: \`${m.outcome}\``);
			if (m.tags.length) meta.push(`Tags: ${m.tags.join(", ")}`);
			if (m.files.length) meta.push(`Files: ${m.files.join(", ")}`);
			out.push("", `_${meta.join(" · ")}_`, "");
		}
	}
	return out.join("\n").trimEnd();
}

const brainBundleEntrySchema = z.strictObject({
	category: memoryCategory,
	title: z.string().trim().min(1).max(160),
	content: z.string().trim().min(1).max(1200),
	tags: z.array(z.string().trim().min(1).max(48)).max(12).default([]),
	files: z.array(z.string().trim().min(1).max(200)).max(12).default([]),
	symbols: z.array(z.string().trim().min(1).max(120)).max(12).default([]),
	confidence: z.number().min(0).max(1).default(0.8),
	status: z.enum(["verified", "provisional"]).default("provisional"),
	outcome: z.enum(["fact", "rejected", "lesson"]).default("fact"),
	evidence: z.array(memoryEvidenceSchema).max(12).default([]),
});

const brainBundleSchema = z.strictObject({
	format: z.literal("ocpt-brain-export"),
	version: z.literal(1),
	exportedAt: z.string().optional(),
	memories: z.array(brainBundleEntrySchema).max(256),
});

/**
 * Serialize Project Brain entries as a lossless, schema-validated JSON bundle.
 */
export function formatBrainJson(
	memories: ProjectMemory[],
	includeAll = false,
): string {
	const selected = memories
		.filter((m) => includeAll || m.status !== "rejected")
		.toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
		.map((m) => ({
			category: m.category,
			title: cleanLine(m.title, 160),
			content: cleanLine(m.content, 1200),
			tags: m.tags.slice(0, 12),
			files: m.files.slice(0, 12),
			symbols: m.symbols.slice(0, 12),
			confidence: m.confidence,
			status:
				m.status === "verified"
					? ("verified" as const)
					: ("provisional" as const),
			outcome: m.outcome ?? ("fact" as const),
			evidence: m.evidence.slice(0, 12),
		}));
	return JSON.stringify(
		{
			format: "ocpt-brain-export",
			version: 1,
			exportedAt: new Date().toISOString(),
			memories: selected,
		},
		null,
		2,
	);
}

/**
 * Parse and validate an exported Project Brain JSON bundle into AddMemoryInput entries.
 */
export function parseBrainImport(raw: string): AddMemoryInput[] {
	if (raw.length > MAX_EXPORT_BYTES) {
		throw new IntakeError("Brain import bundle exceeds 512 KB limit.");
	}
	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(raw);
	} catch {
		throw new IntakeError(
			"Invalid JSON bundle. Export with /ocpt memory export json @file.json.",
		);
	}
	const bundle = brainBundleSchema.safeParse(parsedJson);
	if (!bundle.success) {
		throw new IntakeError(
			"Unrecognized Project Brain export bundle format or schema.",
		);
	}
	const now = new Date().toISOString();
	const entries: AddMemoryInput[] = [];
	for (const item of bundle.data.memories) {
		if (hasSensitiveContent(`${item.title}\n${item.content}`)) continue;
		entries.push({
			category: item.category,
			title: item.title,
			content: item.content,
			tags: item.tags,
			files: item.files,
			symbols: item.symbols,
			confidence: item.confidence,
			status: item.status,
			outcome: item.outcome,
			evidence: item.evidence.length
				? item.evidence
				: [
						{
							type: "user",
							reference: "Imported from workspace Brain bundle",
							provenance: "user",
							observedAt: now,
						},
					],
		});
	}
	return entries;
}

async function resolveSafeWorkspaceTarget(
	workspaceDir: string,
	relPath: string,
	allowedExts: string[],
	mustExist: boolean,
): Promise<string> {
	if (
		!relPath ||
		isAbsolute(relPath) ||
		relPath.includes(":") ||
		relPath.split(/[\\/]/).includes("..")
	) {
		throw new IntakeError(
			`Use a workspace-relative path (${allowedExts.join(" or ")}), e.g. @docs/brain.json.`,
		);
	}
	const lower = relPath.toLowerCase();
	if (!allowedExts.some((ext) => lower.endsWith(ext))) {
		throw new IntakeError(
			`Unsupported extension. Use one of: ${allowedExts.join(", ")}.`,
		);
	}
	const root = await realpath(workspaceDir);
	const candidate = resolve(root, relPath);
	const parentReal = await realpath(dirname(candidate)).catch(() => {
		throw new IntakeError(
			"Target directory does not exist inside the workspace.",
		);
	});
	const relParent = relative(root, parentReal);
	if (
		isAbsolute(relParent) ||
		relParent === ".." ||
		relParent.startsWith(`..${sep}`)
	) {
		throw new IntakeError("Path must remain inside the current workspace.");
	}
	if (mustExist) {
		const targetReal = await realpath(candidate).catch(() => {
			throw new IntakeError(`File not found: ${relPath}`);
		});
		const relTarget = relative(root, targetReal);
		if (
			isAbsolute(relTarget) ||
			relTarget === ".." ||
			relTarget.startsWith(`..${sep}`)
		) {
			throw new IntakeError("Path must remain inside the current workspace.");
		}
		return targetReal;
	}
	return resolve(parentReal, candidate.split(/[\\/]/).pop() ?? "");
}

export async function writeWorkspaceExport(
	r: Runtime,
	sessionID: string,
	relPath: string,
	body: string,
	allowedExts: string[],
): Promise<string> {
	const target = await resolveSafeWorkspaceTarget(
		r.host.location.directory,
		relPath,
		allowedExts,
		false,
	);
	await r.host.permission.assert({
		sessionID,
		action: "write",
		resources: [target],
	});
	const fh = await open(target, "w", 0o600);
	try {
		await fh.writeFile(body, "utf8");
		await fh.sync();
	} finally {
		await fh.close();
	}
	return target;
}

export async function readWorkspaceImport(
	r: Runtime,
	sessionID: string,
	relPath: string,
): Promise<string> {
	const target = await resolveSafeWorkspaceTarget(
		r.host.location.directory,
		relPath,
		[".json"],
		true,
	);
	await r.host.permission.assert({
		sessionID,
		action: "read",
		resources: [target],
	});
	const fh = await open(target, "r");
	try {
		const stat = await fh.stat();
		if (!stat.isFile() || stat.size > MAX_EXPORT_BYTES) {
			throw new IntakeError(
				"Choose a plain JSON Brain export file up to 512 KB.",
			);
		}
		return new TextDecoder("utf-8", { fatal: true }).decode(
			await fh.readFile(),
		);
	} finally {
		await fh.close();
	}
}
