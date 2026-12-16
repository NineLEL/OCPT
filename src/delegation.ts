import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { ComplexityLevel } from "./cognitive.js";
import type { Name, Options } from "./config.js";
import { fact, facts } from "./safety.js";

export const specialistRole = z.enum([
	"Explorer",
	"Architect",
	"Implementer",
	"Reviewer",
	"Tester",
	"Optimizer",
	"Security",
]);
export type SpecialistRole = z.infer<typeof specialistRole>;

export interface RoleContract {
	role: SpecialistRole;
	readOnly: boolean;
	capability?: Name;
	summary: string;
	defaultOutputs: string[];
}

export const roleContracts: Record<SpecialistRole, RoleContract> = {
	Explorer: {
		role: "Explorer",
		readOnly: true,
		summary:
			"Investigates relevant code, symbols, dependencies, history, and affected modules; returns evidence-backed findings.",
		defaultOutputs: ["Affected files and symbols", "Evidence-backed findings"],
	},
	Architect: {
		role: "Architect",
		readOnly: true,
		capability: "ArchGuard",
		summary:
			"Evaluates architecture, constraints, dependency impact, and design alternatives; recommends minimal correct solutions.",
		defaultOutputs: ["Design comparison", "Minimal recommended approach"],
	},
	Implementer: {
		role: "Implementer",
		readOnly: false,
		capability: "DevFlow",
		summary:
			"Implements clearly scoped changes within explicit write boundaries following project conventions.",
		defaultOutputs: ["Changed files", "Verification instructions"],
	},
	Reviewer: {
		role: "Reviewer",
		readOnly: true,
		capability: "ReviewPilot",
		summary:
			"Reviews proposed solutions, challenges assumptions, and finds edge cases, regressions, and unnecessary complexity.",
		defaultOutputs: ["Findings and risks", "Edge cases and regressions"],
	},
	Tester: {
		role: "Tester",
		readOnly: false,
		capability: "TestMind",
		summary:
			"Identifies tests and reproduction steps, runs supported checks, analyzes failures, and evaluates acceptance criteria.",
		defaultOutputs: ["Test results and evidence", "Coverage or gap notes"],
	},
	Optimizer: {
		role: "Optimizer",
		readOnly: true,
		capability: "AgentScope",
		summary:
			"Identifies performance bottlenecks, unnecessary allocations, algorithmic complexity, and resource inefficiencies.",
		defaultOutputs: ["Measured bottlenecks", "Targeted optimization options"],
	},
	Security: {
		role: "Security",
		readOnly: true,
		capability: "SupplyGuard",
		summary:
			"Examines input handling, permission boundaries, auth risks, dangerous operations, and security-sensitive regressions.",
		defaultOutputs: ["Security findings with scope limits", "Mitigations"],
	},
};

export const delegationTaskSchema = z.strictObject({
	id: z.string().min(1).max(64),
	objective: fact,
	role: specialistRole,
	scope: facts,
	constraints: facts,
	exclusions: facts,
	expectedOutputs: facts,
	relevantContext: facts,
	successCriteria: facts,
});
export type DelegationTask = z.infer<typeof delegationTaskSchema>;

export const evidenceQualitySchema = z.enum(["strong", "moderate", "weak"]);
export type EvidenceQuality = z.infer<typeof evidenceQualitySchema>;

export const delegationResultSchema = z.strictObject({
	taskId: z.string().min(1).max(64),
	summary: fact,
	confidence: z.number().min(0).max(1).default(0.7),
	evidenceQuality: evidenceQualitySchema.optional(),
	findings: facts.default([]),
	evidence: facts.default([]),
	recommendations: facts.default([]),
	risks: facts.default([]),
	unresolvedQuestions: facts.default([]),
	changedFiles: facts.default([]),
	verification: facts.default([]),
});
export type DelegationResult = z.infer<typeof delegationResultSchema>;

export const delegationStatus = z.enum([
	"waiting",
	"running",
	"completed",
	"failed",
	"interrupted",
]);
export type DelegationStatus = z.infer<typeof delegationStatus>;

export const delegationRecordSchema = z.strictObject({
	task: delegationTaskSchema,
	status: delegationStatus,
	retries: z.int().nonnegative(),
	childSessionID: z.string().max(160).optional(),
	createdAt: z.string().min(1).max(64),
	updatedAt: z.string().min(1).max(64),
	result: delegationResultSchema.optional(),
	conflictNote: fact.optional(),
	conflictResolved: z.boolean().optional(),
	resolutionNote: fact.optional(),
});
export type DelegationRecord = z.infer<typeof delegationRecordSchema>;

export const createDelegationInput = z.strictObject({
	role: specialistRole,
	objective: fact,
	scope: facts.default([]),
	constraints: facts.default([]),
	exclusions: facts.default([]),
	expectedOutputs: facts.default([]),
	relevantContext: facts.default([]),
	successCriteria: facts.default([]),
	childSessionID: z.string().max(160).optional(),
});
export type CreateDelegationInput = z.input<typeof createDelegationInput>;

export interface SpecialistSelectionInput {
	objective: string;
	description?: string;
	complexity: ComplexityLevel;
	mode: Options["mode"];
	config: Options["delegation"];
	hypotheses?: string[];
	risks?: string[];
	openQuestions?: string[];
	diagnostics?: string[];
}

/**
 * Dynamically select the minimal relevant specialist roles for a task,
 * incorporating task signals, hypotheses, risks, open questions, and diagnostics.
 * Never spawns specialists for trivial/simple tasks or when delegation is off.
 */
export function selectSpecialists(
	input: SpecialistSelectionInput,
): SpecialistRole[] {
	if (!input.config.enabled || input.config.mode === "off") return [];
	if (input.complexity === "trivial" || input.complexity === "simple")
		return [];

	const text = [
		input.objective,
		input.description ?? "",
		...(input.hypotheses ?? []),
		...(input.risks ?? []),
		...(input.openQuestions ?? []),
	].join(" ");
	const diags = new Set(input.diagnostics ?? []);
	const roles: SpecialistRole[] = [];
	const push = (r: SpecialistRole) => {
		if (!roles.includes(r)) roles.push(r);
	};

	const isBug =
		/\b(bug|crash|fail|error|broken|race|leak|deadlock|regression|fix|timeout)\b/i.test(
			text,
		);
	const isArch =
		/\b(architect|refactor|redesign|subsystem|boundary|migration|module|api|coupling)\b/i.test(
			text,
		);
	const isSec =
		/\b(security|auth|permission|credential|secret|encrypt|xss|sqli|injection|audit|token)\b/i.test(
			text,
		);
	const isPerf =
		/\b(perf|performance|slow|latency|memory|allocat|bottleneck|optimiz|cpu|throughput)\b/i.test(
			text,
		);
	const isTest = /\b(test|coverage|regression|flaky|spec|verify)\b/i.test(text);

	if (input.complexity === "moderate") {
		if (isSec) push("Security");
		else if (isPerf) push("Optimizer");
		else if (isArch) push("Architect");
		else if (isBug || diags.has("investigation_loop")) push("Explorer");
		if (isTest || isBug || diags.has("verification_gap")) push("Tester");
		if (diags.has("repeated_failure") && !roles.includes("Reviewer"))
			push("Reviewer");
		return roles.slice(0, Math.min(2, input.config.maxWorkersPerObjective));
	}

	// complex or critical
	push("Explorer");
	if (isSec || input.complexity === "critical") push("Security");
	if (isPerf) push("Optimizer");
	if (isArch || isBug || input.complexity === "critical") push("Architect");
	if (
		input.mode === "maximum" ||
		input.complexity === "critical" ||
		isArch ||
		isSec ||
		diags.has("repeated_failure")
	) {
		push("Reviewer");
	}
	push("Tester");

	return roles.slice(0, input.config.maxWorkersPerObjective);
}

function normalizeScope(entry: string): string {
	return entry.replaceAll("\\", "/").replace(/^\.\//, "").toLowerCase();
}

function scopesOverlap(a: string[], b: string[]): boolean {
	if (!a.length || !b.length) return true;
	const normA = a.map(normalizeScope);
	const normB = b.map(normalizeScope);
	return normA.some((x) =>
		normB.some(
			(y) =>
				x === y ||
				x.startsWith(`${y}/`) ||
				y.startsWith(`${x}/`) ||
				x === "*" ||
				y === "*",
		),
	);
}

const CONCRETE_EVIDENCE_RE =
	/(?:[\w./-]+\.[a-z0-9]{1,8}(?::\d+)?|\b(?:test|pass|passed|exit code 0|sha256|line \d+|symbol|stack trace)\b)/i;

export function assessEvidenceQuality(
	result: Pick<DelegationResult, "evidence" | "verification" | "findings">,
): EvidenceQuality {
	const concrete = result.evidence.filter((e) =>
		CONCRETE_EVIDENCE_RE.test(e),
	).length;
	const hasVerify = result.verification.length > 0;
	if (
		(concrete >= 2 || (concrete >= 1 && hasVerify)) &&
		result.findings.length >= 1
	) {
		return "strong";
	}
	if (concrete >= 1 || result.evidence.length >= 2) {
		return "moderate";
	}
	return "weak";
}

/**
 * Create a validated, budget-checked delegation record.
 */
export function createDelegation(
	existing: DelegationRecord[],
	raw: CreateDelegationInput,
	config: Options["delegation"],
): DelegationRecord {
	if (!config.enabled || config.mode === "off") {
		throw Error("Delegation is disabled in configuration");
	}
	const input = createDelegationInput.parse(raw);
	const contract = roleContracts[input.role];

	// Implementers require explicit write scope
	if (input.role === "Implementer" && input.scope.length === 0) {
		throw Error("Implementer delegation requires an explicit write scope");
	}

	const active = existing.filter(
		(d) => d.status === "running" || d.status === "waiting",
	);
	if (active.length >= config.maxConcurrentWorkers) {
		throw Error(
			`Concurrent worker limit reached (${config.maxConcurrentWorkers})`,
		);
	}
	if (existing.length >= config.maxWorkersPerObjective) {
		throw Error(
			`Objective worker budget reached (${config.maxWorkersPerObjective})`,
		);
	}

	// Prevent redundant active investigation for the same role + objective
	const duplicate = active.find(
		(d) =>
			d.task.role === input.role &&
			d.task.objective.toLowerCase() === input.objective.toLowerCase(),
	);
	if (duplicate) {
		throw Error("Duplicate active delegation for the same role and objective");
	}

	// Prevent parallel investigations if disallowed
	if (
		!config.allowParallelInvestigations &&
		contract.readOnly &&
		active.some((d) => roleContracts[d.task.role].readOnly)
	) {
		throw Error("Parallel read-only investigations are disabled");
	}

	// Prevent overlapping write operations unless parallel implementations are allowed
	if (!contract.readOnly) {
		const activeWriters = active.filter(
			(d) => !roleContracts[d.task.role].readOnly,
		);
		if (activeWriters.length > 0) {
			if (!config.allowParallelImplementations) {
				throw Error("Parallel write delegations are disabled");
			}
			if (activeWriters.some((d) => scopesOverlap(d.task.scope, input.scope))) {
				throw Error("Overlapping write scopes between active workers");
			}
		}
	}

	const now = new Date().toISOString();
	return delegationRecordSchema.parse({
		task: {
			id: `del_${randomUUID().replaceAll("-", "").slice(0, 10)}`,
			objective: input.objective,
			role: input.role,
			scope: input.scope,
			constraints: input.constraints,
			exclusions: input.exclusions,
			expectedOutputs: input.expectedOutputs.length
				? input.expectedOutputs
				: contract.defaultOutputs,
			relevantContext: input.relevantContext,
			successCriteria: input.successCriteria,
		},
		status: "running",
		retries: 0,
		childSessionID: input.childSessionID,
		createdAt: now,
		updatedAt: now,
	});
}

export function completeDelegation(
	records: DelegationRecord[],
	rawResult: unknown,
	config: Options["delegation"],
	failed = false,
): DelegationRecord {
	const result = delegationResultSchema.parse(rawResult);
	const record = records.find((d) => d.task.id === result.taskId);
	if (!record) throw Error("Delegation task not found");

	if (!failed && config.requireEvidence && result.evidence.length === 0) {
		throw Error(
			"Delegation completion requires at least one concrete evidence reference",
		);
	}
	if (
		roleContracts[record.task.role].readOnly &&
		result.changedFiles.length > 0
	) {
		throw Error(
			`${record.task.role} is read-only and must not report changed files`,
		);
	}

	result.evidenceQuality =
		result.evidenceQuality ?? assessEvidenceQuality(result);
	record.result = result;
	record.status = failed ? "failed" : "completed";
	record.conflictResolved = false;
	record.updatedAt = new Date().toISOString();
	return record;
}

export function retryDelegation(
	records: DelegationRecord[],
	taskId: string,
	config: Options["delegation"],
): DelegationRecord {
	const record = records.find((d) => d.task.id === taskId);
	if (!record) throw Error("Delegation task not found");
	if (record.status !== "failed" && record.status !== "interrupted") {
		throw Error("Only failed or interrupted delegations can be retried");
	}
	if (record.retries >= config.maxRetriesPerWorker) {
		throw Error(`Worker retry limit reached (${config.maxRetriesPerWorker})`);
	}
	record.retries++;
	record.status = "running";
	record.updatedAt = new Date().toISOString();
	return record;
}

export function resolveDelegationConflict(
	records: DelegationRecord[],
	taskIds: string[],
	resolutionNote: string,
): number {
	const note = fact.parse(resolutionNote);
	const set = new Set(taskIds);
	let count = 0;
	const now = new Date().toISOString();
	for (const rec of records) {
		if (set.has(rec.task.id)) {
			rec.conflictResolved = true;
			rec.resolutionNote = note;
			rec.updatedAt = now;
			count++;
		}
	}
	if (count === 0) throw Error("No matching delegation tasks found");
	return count;
}

export function reconcileInterruptedDelegations(
	records: DelegationRecord[],
): number {
	let count = 0;
	const now = new Date().toISOString();
	for (const rec of records) {
		if (rec.status === "running") {
			rec.status = "interrupted";
			rec.updatedAt = now;
			count++;
		}
	}
	return count;
}

export interface DelegationConflict {
	taskIds: [string, string];
	roles: [SpecialistRole, SpecialistRole];
	topic: string;
	reason: string;
	evidenceA: string[];
	evidenceB: string[];
	severity: "high" | "medium";
	resolved: boolean;
}

const negationWords =
	/\b(not|no|never|avoid|reject|unsafe|incorrect|invalid|do not|don't|shouldn't|cannot|instead of|breaks|regress)\b/i;

function extractFileStems(items: string[]): Set<string> {
	const stems = new Set<string>();
	for (const item of items) {
		const matches = item.match(/[\w./-]+\.[a-z0-9]{1,8}(?::\d+)?/gi) ?? [];
		for (const m of matches) {
			stems.add(normalizeScope(m.replace(/:\d+$/, "")));
		}
	}
	return stems;
}

/**
 * Evidence-based conflict detection across completed worker findings, scopes,
 * and recommendations. Preserves disagreements until explicitly reconciled.
 */
export function detectConflicts(
	records: DelegationRecord[],
): DelegationConflict[] {
	const completed = records.filter((r) => r.status === "completed" && r.result);
	const conflicts: DelegationConflict[] = [];

	for (let i = 0; i < completed.length; i++) {
		for (let j = i + 1; j < completed.length; j++) {
			const a = completed[i];
			const b = completed[j];
			if (!a?.result || !b?.result) continue;

			const textA = [
				a.result.summary,
				...a.result.recommendations,
				...a.result.findings,
			].join(" ");
			const textB = [
				b.result.summary,
				...b.result.recommendations,
				...b.result.findings,
			].join(" ");
			const wordsA = new Set(
				textA
					.toLowerCase()
					.split(/[^a-z0-9_]+/)
					.filter((w) => w.length >= 4),
			);
			const wordsB = new Set(
				textB
					.toLowerCase()
					.split(/[^a-z0-9_]+/)
					.filter((w) => w.length >= 4),
			);
			const sharedTerms: string[] = [];
			for (const w of wordsA) if (wordsB.has(w)) sharedTerms.push(w);

			const filesA = extractFileStems([...a.task.scope, ...a.result.evidence]);
			const filesB = extractFileStems([...b.task.scope, ...b.result.evidence]);
			const sharedFiles = [...filesA].filter((f) => filesB.has(f));

			const polarityMismatch =
				(sharedTerms.length >= 2 || sharedFiles.length >= 1) &&
				negationWords.test(textA) !== negationWords.test(textB);
			const reviewRisk =
				(a.task.role === "Reviewer" || a.task.role === "Security") &&
				a.result.risks.length > 0 &&
				(b.task.role === "Architect" || b.task.role === "Implementer");
			const reverseReviewRisk =
				(b.task.role === "Reviewer" || b.task.role === "Security") &&
				b.result.risks.length > 0 &&
				(a.task.role === "Architect" || a.task.role === "Implementer");

			if (polarityMismatch || reviewRisk || reverseReviewRisk) {
				const resolved = Boolean(a.conflictResolved && b.conflictResolved);
				const topic = sharedFiles.length
					? sharedFiles.slice(0, 2).join(", ")
					: sharedTerms.slice(0, 3).join(", ") || "overlapping scope";
				const isSecurityOrHigh =
					a.task.role === "Security" ||
					b.task.role === "Security" ||
					polarityMismatch;
				conflicts.push({
					taskIds: [a.task.id, b.task.id],
					roles: [a.task.role, b.task.role],
					topic,
					reason: polarityMismatch
						? `${a.task.role} and ${b.task.role} returned opposing conclusions on ${topic}`
						: `${reviewRisk ? a.task.role : b.task.role} raised risks that must be reconciled with ${reviewRisk ? b.task.role : a.task.role}`,
					evidenceA: a.result.evidence.slice(0, 3),
					evidenceB: b.result.evidence.slice(0, 3),
					severity: isSecurityOrHigh ? "high" : "medium",
					resolved,
				});
			}
		}
	}
	return conflicts;
}

export interface DelegationSynthesis {
	completed: number;
	running: number;
	failed: number;
	interrupted: number;
	strongEvidence: number;
	unresolvedConflicts: number;
	keyFindings: string[];
	openRisks: string[];
	unresolvedQuestions: string[];
}

export function synthesizeDelegations(
	records: DelegationRecord[],
): DelegationSynthesis {
	const completed = records.filter((r) => r.status === "completed");
	const conflicts = detectConflicts(records).filter((c) => !c.resolved);
	return {
		completed: completed.length,
		running: records.filter((r) => r.status === "running").length,
		failed: records.filter((r) => r.status === "failed").length,
		interrupted: records.filter((r) => r.status === "interrupted").length,
		strongEvidence: completed.filter(
			(r) =>
				(r.result?.evidenceQuality ??
					(r.result ? assessEvidenceQuality(r.result) : "weak")) === "strong",
		).length,
		unresolvedConflicts: conflicts.length,
		keyFindings: completed
			.flatMap((r) =>
				(r.result?.findings ?? []).map(
					(f) => `[${r.task.role}] ${f.slice(0, 120)}`,
				),
			)
			.slice(-6),
		openRisks: completed
			.flatMap((r) =>
				(r.result?.risks ?? []).map(
					(rk) => `[${r.task.role}] ${rk.slice(0, 120)}`,
				),
			)
			.slice(-5),
		unresolvedQuestions: completed
			.flatMap((r) => r.result?.unresolvedQuestions ?? [])
			.slice(-4),
	};
}

export function buildNativeDelegationPrompt(
	assignment: DelegationTask,
	nativeToolName?: string,
): string {
	const contract = roleContracts[assignment.role];
	const lines = [
		`Role: ${assignment.role} (${contract.readOnly ? "read-only" : "scoped write"})`,
		`Task ID: ${assignment.id}`,
		`Objective: ${assignment.objective}`,
		...(assignment.scope.length
			? [`Scope: ${assignment.scope.join(", ")}`]
			: []),
		...(assignment.constraints.length
			? [`Constraints: ${assignment.constraints.join("; ")}`]
			: []),
		...(assignment.exclusions.length
			? [`Exclusions: ${assignment.exclusions.join("; ")}`]
			: []),
		`Expected outputs: ${assignment.expectedOutputs.join("; ")}`,
		...(assignment.successCriteria.length
			? [`Success criteria: ${assignment.successCriteria.join("; ")}`]
			: []),
		"Return concise structured findings, concrete file/test evidence, confidence (0-1), risks, and unresolved questions.",
	];
	if (nativeToolName) {
		lines.unshift(`Delegate via native OpenCode tool \`${nativeToolName}\`:`);
	}
	return lines.join("\n");
}
