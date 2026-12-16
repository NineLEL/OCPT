import { randomUUID } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import type { Options } from "./config.js";
import {
	adapt,
	digest,
	invalidate,
	recordEvent,
	rest,
	savePoint,
	type Task,
} from "./state.js";

export type Observation = {
	tool: string;
	id: string;
	input: unknown;
	status: "completed" | "error";
	result?: { content?: unknown; metadata?: Readonly<Record<string, unknown>> };
};
function command(input: unknown) {
	return typeof input === "object" &&
		input &&
		"command" in input &&
		typeof input.command === "string"
		? input.command
		: "";
}
const runner =
	/^(?:(?:npm|pnpm|bun|yarn)(?: run)? (test|check|typecheck|lint|build|validate)|node --test|(?:npx |pnpm exec |bunx |uv run )?(vitest|jest|tsc|pytest|ruff|biome|eslint|oxlint|playwright|mocha|ava|mypy|pyright|flake8)|(?:go|cargo|dotnet) (test|check|clippy|vet|build)|python3? -m pytest|(?:make|just) (test|check|lint|typecheck|build))(?=[:\s]|$)/;
function category(
	input: unknown,
	settings?: Options,
): NonNullable<Task["proofs"][number]["check"]> {
	const cmd = command(input).trim();
	const custom = settings?.verification?.extraChecks.find(
		(c) => cmd === c.prefix || cmd.startsWith(`${c.prefix} `),
	);
	if (custom) return custom.category;
	const match = cmd.match(runner);
	switch (match?.[1] ?? match?.[2] ?? match?.[3] ?? match?.[4]) {
		case "tsc":
		case "typecheck":
		case "mypy":
		case "pyright":
			return "typecheck";
		case "lint":
		case "ruff":
		case "biome":
		case "eslint":
		case "oxlint":
		case "clippy":
		case "vet":
		case "flake8":
			return "lint";
		case "build":
			return "build";
		case "check":
			return "check";
		case "validate":
			return "validate";
		default:
			return "test";
	}
}

/**
 * Extract concrete file/directory targets from a targeted check command.
 * Returns undefined for global checks (e.g. `npm test`) so they invalidate conservatively.
 */
export function extractCheckScope(cmd: string): string[] | undefined {
	const tokens = cmd.trim().split(/\s+/).slice(1);
	const targets: string[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const tok = tokens[i];
		if (!tok) continue;
		if (tok === "--package" || tok === "-p" || tok === "-k") {
			const next = tokens[i + 1]?.replace(/^["']|["']$/g, "");
			if (next && !next.startsWith("-")) {
				targets.push(next);
				i++;
			}
			continue;
		}
		if (tok.startsWith("-")) continue;
		if (
			/^(?:run|exec|test|check|typecheck|lint|build|validate|clippy|vet|vitest|jest|tsc|pytest|ruff|biome|eslint|oxlint|playwright|mocha|ava|mypy|pyright|flake8|python|python3|-m|--test)$/.test(
				tok,
			)
		)
			continue;
		if (/[/\\.]/.test(tok)) {
			targets.push(tok.replace(/^["']|["']$/g, "").replaceAll("\\", "/"));
		}
	}
	return targets.length ? targets.slice(0, 8) : undefined;
}

/**
 * Extract concrete file path(s) modified by a mutating tool call when determinable.
 * Returns undefined for shell commands or unknown inputs to ensure conservative invalidation.
 */
export function extractMutatedPaths(
	tool: string,
	input: unknown,
): string[] | undefined {
	if (/^(shell|bash)$/.test(tool)) return undefined;
	if (!input || typeof input !== "object") return undefined;
	const obj = input as Record<string, unknown>;
	const paths: string[] = [];

	for (const key of [
		"path",
		"filePath",
		"file",
		"file_path",
		"target",
		"old_path",
		"new_path",
		"destination",
	]) {
		const val = obj[key];
		if (typeof val === "string" && val.trim()) paths.push(val.trim());
	}
	for (const listKey of ["files", "file_paths"]) {
		const arr = obj[listKey];
		if (!Array.isArray(arr)) continue;
		for (const item of arr) {
			if (typeof item === "string" && item.trim()) paths.push(item.trim());
			else if (
				item &&
				typeof item === "object" &&
				typeof (item as Record<string, unknown>).path === "string"
			) {
				paths.push(String((item as Record<string, unknown>).path).trim());
			}
		}
	}
	if (Array.isArray(obj.edits)) {
		for (const item of obj.edits) {
			if (
				item &&
				typeof item === "object" &&
				typeof (item as Record<string, unknown>).path === "string"
			) {
				paths.push(String((item as Record<string, unknown>).path).trim());
			}
		}
	}
	if (tool === "patch" || tool === "apply_patch") {
		const raw = JSON.stringify(input);
		const matches = raw.matchAll(
			/\*\*\* (?:Update|Add|Delete|Move to) File:\s*([^\s"\\]+)/g,
		);
		for (const m of matches) {
			if (m[1]) paths.push(m[1]);
		}
	}

	const unique = [...new Set(paths)].slice(0, 12);
	return unique.length ? unique : undefined;
}

function passedTests(output: string) {
	// A successful suite/file count alone doesn't establish that a test ran.
	if (/^\s*(?:#|ℹ) (?:pass|tests) 0\b/im.test(output)) return false;
	return output.split(/\r?\n/).some((line) => {
		if (
			/\b(?:test (?:suites?|files?)|no tests? (?:found|to run)|no test files)\b/i.test(
				line,
			)
		)
			return false;
		return /\b[1-9]\d* (?:tests? )?passed\b|^\s*(?:#|ℹ) pass [1-9]\d*\b|^\s*[1-9]\d* pass\s*$|\bPassed:\s*[1-9]\d*\b|^ok\s+\S+\s+(?:[\d.]+s|\(cached\))/i.test(
			line,
		);
	});
}
export function checkCommand(tool: string, input: unknown, settings?: Options) {
	const cmd = command(input).trim();
	const customMatch = settings?.verification?.extraChecks.some(
		(c) => cmd === c.prefix || cmd.startsWith(`${c.prefix} `),
	);
	return (
		/^(shell|bash)$/.test(tool) &&
		(runner.test(cmd) || Boolean(customMatch)) &&
		!/[\r\n;&|<>`$]/.test(cmd) &&
		!/(?:--watch|--help|--version|--fix|--write|--list|--dry-run|--updateSnapshot|--passWithNoTests)\b/.test(
			cmd,
		)
	);
}
export function highImpact(tool: string, input: unknown, settings?: Options) {
	if (/^(?:delete|remove|deploy|publish|install|push)$/.test(tool)) return true;
	if (tool === "patch" || tool === "apply_patch")
		return /\*\*\* (?:Delete File|Move to):/.test(JSON.stringify(input));
	if (tool !== "bash" && tool !== "shell") return false;
	const cmd = command(input).trim();
	const allowList = settings?.guardrails?.allowHighImpact ?? [];
	if (
		allowList.some((prefix) => {
			const clean = prefix.trim().toLowerCase();
			return (
				Boolean(clean) &&
				(cmd.toLowerCase() === clean ||
					cmd.toLowerCase().startsWith(`${clean} `))
			);
		})
	) {
		return false;
	}
	const extraBlocked = settings?.guardrails?.extraHighImpact ?? [];
	if (
		extraBlocked.some((prefix) => {
			const clean = prefix.trim().toLowerCase();
			return Boolean(clean) && cmd.toLowerCase().includes(clean);
		})
	) {
		return true;
	}
	return /\b(?:rm|rmdir|del|Remove-Item|drop|deploy|publish|chmod|chown|sudo)\b|\bgit\s+(?:reset|push|clean|restore|checkout|branch\s+-[dD]|worktree\s+remove|rebase|commit)\b|\b(?:npm|bun|yarn|pnpm|pip|cargo)\s+(?:i|ci|install|add|remove|update|upgrade|uninstall)\b/i.test(
		cmd,
	);
}
export function risk(tool: string, input: unknown) {
	if (
		tool === "ocpt" ||
		/^(?:read|glob|grep|ast_grep_search|aft_(?:inspect|outline|search|zoom|callgraph|conflicts)|ctx_(?:search|expand)|codegraph_(?:codegraph_)?explore|webfetch|websearch|bash_status|bash_watch)$/.test(
			tool,
		)
	)
		return false;
	if (/^(shell|bash)$/.test(tool)) {
		const cmd = command(input).trim();
		if (
			/^(?:pwd|Get-Location|(?:node|npm|pnpm|yarn|bun|git|python3?|tsc|opencode) --version|node -v)$/.test(
				cmd,
			)
		)
			return false;
		if (
			/^git (status|diff|log|show|worktree list)\b/.test(cmd) &&
			!/[;&|<>`$\r\n]/.test(cmd) &&
			!/(?:--output|--ext-diff|--textconv|--exec)/.test(cmd)
		)
			return false;
	}
	return true;
}
export function before(
	t: Task,
	id: string,
	check = false,
	mutatedPaths?: string[],
	sharedConfigPatterns?: string[],
) {
	if (t.recovery.uncertain)
		throw Error(
			"Inspect the previous outcome and record reconciled before another action",
		);
	const key = digest(id);
	if (t.recovery.pending.includes(key)) throw Error("Duplicate action");
	if (check) {
		// Even if an edit finishes first, a check that overlapped it stays stale.
		t.recovery.checks[key] =
			!t.waiting && t.recovery.pending.every((id) => id in t.recovery.checks);
	} else {
		invalidate(t, mutatedPaths, sharedConfigPatterns);
		savePoint(t, "Before potentially mutating action");
	}
	t.recovery.pending.push(key);
	if (!t.waiting) t.phase = "act";
}
export function after(t: Task, event: Observation, settings: Options) {
	const { input, tool, id, result } = event;
	const key = digest(id),
		pending = t.recovery.pending.includes(key);
	const eligible = t.recovery.checks[key];
	delete t.recovery.checks[key];
	t.recovery.pending = t.recovery.pending.filter((x) => x !== key);
	const metadata = result?.metadata;
	const code = metadata?.exitCode ?? metadata?.exit ?? metadata?.code;
	const content =
		typeof result?.content === "string"
			? result.content
			: Array.isArray(result?.content)
				? result.content.map((p) => p?.text).join("\n")
				: "";
	const output = stripVTControlCharacters(content);
	const failure =
		event.status === "error" ||
		(typeof code === "number" && code !== 0) ||
		/\bexit(?:ed)?(?: code| with code)?[: ]+[1-9]\d*\b|(?:#|ℹ) fail [1-9]\d*\b|\b[1-9]\d* (failed|errors?)\b|\bFailed:\s*[1-9]\d*\b|^FAIL\b/im.test(
			output,
		);
	const check = checkCommand(tool, input, settings);
	if (t.waiting) {
		if (pending && failure) {
			if (check) invalidate(t);
			else t.recovery.uncertain = true;
		}
		return;
	}
	if (failure) {
		t.failures++;
		if (check) {
			recordEvent(
				t,
				"verification_failed",
				`Check failed: ${command(input).slice(0, 120) || tool}`,
			);
		}
		if (check || !pending)
			adapt(
				t,
				"A tool failed. Isolate the cause, try an independent step or propose a revised plan.",
			);
		if (check) invalidate(t);
		if (pending && !check) {
			t.recovery.uncertain = true;
			rest(t, "Action failed; inspect partial effects", undefined, true);
		} else if (t.failures >= settings.maxFailures)
			rest(t, "Repeated tool failures; change approach", undefined, true);
		return;
	}
	t.phase = "observe";
	if (!pending || !check || !eligible || t.recovery.uncertain) return;
	if (
		typeof input === "object" &&
		input &&
		"background" in input &&
		input.background
	)
		return;
	if (/background task|promoted to background|no tests found/i.test(output))
		return;
	const checkName = category(input, settings);
	const success =
		checkName === "test"
			? passedTests(output)
			: code === 0 ||
				/\bexit code[: ]+0\b/i.test(output) ||
				passedTests(output);
	if (success) {
		delete t.strategy.reason;
		delete t.strategy.deferred;
		const cmdText = command(input).trim();
		const scope = extractCheckScope(cmdText);
		t.proofs = [
			...t.proofs.slice(-11),
			{
				id: randomUUID(),
				tool,
				at: Date.now(),
				check: checkName,
				proof: digest(content),
				...(scope?.length ? { scope } : {}),
			},
		];
		t.failures = 0;
	}
}

export class Metrics {
	private starts = new Map<string, number>();
	toolMs = new Map<string, number>();
	repeatedReads = 0;
	repeatedSearches = 0;
	start(id: string) {
		if (this.starts.size >= 256) this.starts.clear();
		this.starts.set(id, performance.now());
	}
	calls = new Map<string, number>();
	repeats = 0;
	failures = 0;
	loops = 0;
	last = "";
	streak = 0;
	seen = new Set<string>();
	times = new Map<string, number>();
	since = Date.now();
	phase = "idle";
	usage?: {
		input: number;
		output: number;
		cost: number;
		cache?: { read: number; write: number };
	};
	observe(e: Observation) {
		const start = this.starts.get(e.id);
		if (start !== undefined) {
			this.toolMs.set(
				e.tool,
				(this.toolMs.get(e.tool) ?? 0) + performance.now() - start,
			);
			this.starts.delete(e.id);
		}
		this.calls.set(e.tool, (this.calls.get(e.tool) ?? 0) + 1);
		// A changed shell description or UI label is not a new read/search.
		const input =
			e.input && typeof e.input === "object" && !Array.isArray(e.input)
				? Object.fromEntries(
						Object.entries(e.input)
							.filter(([k]) => k !== "description")
							.sort(([a], [b]) => a.localeCompare(b)),
					)
				: e.input;
		const hash = digest(`${e.tool}:${JSON.stringify(input)}`);
		if (this.seen.has(hash)) {
			this.repeats++;
			if (/^(read|aft_zoom|aft_outline)$/.test(e.tool)) this.repeatedReads++;
			if (/^(grep|glob|aft_search|ast_grep_search)$/.test(e.tool))
				this.repeatedSearches++;
		}
		if (this.seen.size >= 256) this.seen.clear();
		this.seen.add(hash);
		this.streak = this.last === hash ? this.streak + 1 : 1;
		this.last = hash;
		if (this.streak === 3) this.loops++;
		if (e.status === "error") this.failures++;
	}
	change(phase: string) {
		const now = Date.now();
		this.times.set(
			this.phase,
			(this.times.get(this.phase) ?? 0) + now - this.since,
		);
		this.since = now;
		this.phase = phase;
	}
}
