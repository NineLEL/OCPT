import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import lockfile from "proper-lockfile";
import { z } from "zod";
import { digest, fact } from "./safety.js";

export const memoryCategory = z.enum([
	"architecture",
	"convention",
	"dependency",
	"decision",
	"known_issue",
	"lesson",
	"constraint",
	"environment",
	"testing",
]);
export type MemoryCategory = z.infer<typeof memoryCategory>;

export const memoryStatus = z.enum([
	"provisional",
	"verified",
	"stale",
	"disputed",
	"rejected",
]);
export type MemoryStatus = z.infer<typeof memoryStatus>;

export const memoryEvidenceType = z.enum([
	"file",
	"symbol",
	"test",
	"tool",
	"user",
]);

export const memoryProvenance = z.enum([
	"user",
	"file",
	"symbol",
	"test",
	"tool",
	"specialist",
	"inference",
]);
export type MemoryProvenance = z.infer<typeof memoryProvenance>;

export const memoryOutcome = z.enum(["fact", "rejected", "lesson"]);
export type MemoryOutcome = z.infer<typeof memoryOutcome>;

export const memoryEvidenceSchema = z.strictObject({
	type: memoryEvidenceType,
	reference: fact,
	observedAt: z.string().min(1).max(64),
	revision: z.string().min(1).max(128).optional(),
	summary: fact.optional(),
	provenance: memoryProvenance.optional(),
	contentHash: z
		.string()
		.regex(/^[a-f0-9]{64}$/)
		.optional(),
	confidence: z.number().min(0).max(1).optional(),
});
export type MemoryEvidence = z.infer<typeof memoryEvidenceSchema>;

const idRef = z.string().min(1).max(64);

export const projectMemorySchema = z.strictObject({
	id: idRef,
	workspaceId: z.string().min(1).max(128),
	category: memoryCategory,
	title: fact,
	content: fact,
	tags: z.array(z.string().trim().min(1).max(48)).max(16),
	evidence: z.array(memoryEvidenceSchema).max(12),
	confidence: z.number().min(0).max(1),
	status: memoryStatus,
	outcome: memoryOutcome.optional(),
	sourceTaskId: z.string().max(64).optional(),
	consolidationKey: z.string().max(128).optional(),
	files: z.array(fact).max(16).default([]),
	symbols: z.array(fact).max(16).default([]),
	relatedIds: z.array(idRef).max(12).default([]),
	contradictsIds: z.array(idRef).max(12).default([]),
	supersededBy: idRef.optional(),
	staleReason: fact.optional(),
	createdAt: z.string().min(1).max(64),
	updatedAt: z.string().min(1).max(64),
	lastVerifiedAt: z.string().min(1).max(64).optional(),
	accessCount: z.int().nonnegative(),
});
export type ProjectMemory = z.infer<typeof projectMemorySchema>;

export const addMemoryInput = z.strictObject({
	category: memoryCategory,
	title: fact,
	content: fact,
	tags: z.array(z.string().trim().min(1).max(48)).max(16).default([]),
	evidence: z.array(memoryEvidenceSchema).max(12).default([]),
	confidence: z.number().min(0).max(1).default(0.6),
	status: memoryStatus.default("provisional"),
	outcome: memoryOutcome.optional(),
	sourceTaskId: z.string().max(64).optional(),
	consolidationKey: z.string().max(128).optional(),
	files: z.array(fact).max(16).default([]),
	symbols: z.array(fact).max(16).default([]),
	relatedIds: z.array(idRef).max(12).default([]),
	contradictsIds: z.array(idRef).max(12).default([]),
});
export type AddMemoryInput = z.input<typeof addMemoryInput>;

const MAX_MEMORIES = 256;
const MAX_HASH_BYTES = 256 * 1024;

const brainFormat = z.strictObject({
	version: z.literal(1),
	workspaceId: z.string().min(1).max(128),
	memories: z.array(projectMemorySchema).max(MAX_MEMORIES),
});
type BrainData = z.infer<typeof brainFormat>;

class FutureBrainVersion extends Error {}

function encode(data: BrainData) {
	return JSON.stringify({
		...data,
		checksum: digest(JSON.stringify(data.memories)),
	});
}

function decode(raw: string): BrainData {
	const value = JSON.parse(raw);
	if (value?.version > 1)
		throw new FutureBrainVersion(
			"Upgrade OCPT before opening this workspace memory",
		);
	if (value?.checksum !== digest(JSON.stringify(value.memories)))
		throw Error("Project memory checksum mismatch");
	return brainFormat.parse({
		version: value.version,
		workspaceId: value.workspaceId,
		memories: value.memories,
	});
}

async function atomic(path: string, body: string, check: () => void) {
	const temp = `${path}.${randomUUID()}.tmp`;
	try {
		const file = await open(temp, "wx", 0o600);
		try {
			await file.writeFile(body);
			await file.sync();
		} finally {
			await file.close();
		}
		check();
		await rename(temp, path);
	} finally {
		await rm(temp, { force: true });
	}
}

const STOP_WORDS = new Set([
	"the",
	"and",
	"for",
	"that",
	"with",
	"this",
	"from",
	"into",
	"when",
	"where",
	"what",
	"which",
	"their",
	"there",
	"have",
	"been",
	"were",
	"will",
	"should",
	"must",
	"also",
	"only",
	"more",
	"than",
	"then",
	"use",
	"used",
	"using",
]);

function tokenize(text: string): string[] {
	return text
		.toLowerCase()
		.replace(/[^a-z0-9_./-]+/g, " ")
		.split(/\s+/)
		.filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function normalizePath(p: string): string {
	return p.replaceAll("\\", "/").replace(/^\.\//, "").toLowerCase().trim();
}

function jaccard(a: Set<string>, b: Set<string>): number {
	if (!a.size || !b.size) return 0;
	let intersection = 0;
	for (const x of a) if (b.has(x)) intersection++;
	return intersection / (a.size + b.size - intersection);
}

const NEGATION_RE =
	/\b(?:not|no|never|avoid|cannot|can't|won't|don't|doesn't|isn't|aren't|disable|disabled|forbidden|must not|do not|unsafe|incompatible|reject|rejected|instead of)\b/i;

function sharedNormalizedPaths(a: string[], b: string[]): number {
	if (!a.length || !b.length) return 0;
	const setA = new Set(a.map(normalizePath));
	let count = 0;
	for (const p of b) {
		const norm = normalizePath(p);
		for (const x of setA) {
			if (x === norm || x.endsWith(`/${norm}`) || norm.endsWith(`/${x}`)) {
				count++;
				break;
			}
		}
	}
	return count;
}

function isContradictory(
	existing: ProjectMemory,
	incoming: {
		category: MemoryCategory;
		title: string;
		content: string;
		files: string[];
		symbols: string[];
		outcome?: MemoryOutcome;
		contradictsIds: string[];
	},
): boolean {
	if (incoming.contradictsIds.includes(existing.id)) return true;
	if (existing.status === "rejected") return false;
	if (existing.outcome === "rejected" || incoming.outcome === "rejected") {
		return false;
	}
	const existingText = `${existing.title} ${existing.content}`;
	const incomingText = `${incoming.title} ${incoming.content}`;
	const negA = NEGATION_RE.test(existingText);
	const negB = NEGATION_RE.test(incomingText);
	if (negA === negB) return false;

	const tokensA = new Set(tokenize(existingText));
	const tokensB = new Set(tokenize(incomingText));
	let shared = 0;
	for (const t of tokensA) if (tokensB.has(t)) shared++;
	const fileOverlap = sharedNormalizedPaths(
		[
			...existing.files,
			...existing.evidence
				.filter((e) => e.type === "file")
				.map((e) => e.reference),
		],
		incoming.files,
	);
	const symOverlap = existing.symbols.filter((s) =>
		incoming.symbols.some((is) => is.toLowerCase() === s.toLowerCase()),
	).length;
	const sameCategory = existing.category === incoming.category;
	const overlapScore = jaccard(tokensA, tokensB);

	return (
		(sameCategory && shared >= 2 && overlapScore >= 0.25) ||
		((fileOverlap > 0 || symOverlap > 0) && shared >= 2)
	);
}

function hasDirectVerification(evidence: MemoryEvidence[]): boolean {
	return evidence.some(
		(e) =>
			e.provenance !== "inference" &&
			e.provenance !== "specialist" &&
			(e.type === "file" ||
				e.type === "symbol" ||
				e.type === "test" ||
				e.type === "tool" ||
				e.type === "user"),
	);
}

export async function fingerprintWorkspaceFile(
	workspaceDir: string,
	reference: string,
): Promise<string | undefined> {
	try {
		const root = resolve(workspaceDir);
		const target = isAbsolute(reference)
			? resolve(reference)
			: resolve(root, reference);
		const rel = relative(root, target);
		if (rel.startsWith("..") || isAbsolute(rel)) return undefined;
		const info = await stat(target);
		if (!info.isFile() || info.size > MAX_HASH_BYTES) return undefined;
		const bytes = await readFile(target);
		return digest(bytes.toString("base64"));
	} catch {
		return undefined;
	}
}

export interface SearchOptions {
	limit?: number;
	category?: MemoryCategory;
	categories?: MemoryCategory[];
	status?: MemoryStatus;
	files?: string[];
	symbols?: string[];
	constraints?: string[];
	hypotheses?: string[];
	openQuestions?: string[];
	discoveries?: string[];
	failures?: string[];
	sourceTaskId?: string;
	includeRejected?: boolean;
	includeStale?: boolean;
	includeDisputed?: boolean;
	trackAccess?: boolean;
}

export interface BrainSnapshot {
	total: number;
	limit: number;
	byCategory: Partial<Record<MemoryCategory, number>>;
	byStatus: Partial<Record<MemoryStatus, number>>;
	pruneCount: number;
	recent: ProjectMemory[];
}

export interface ScoredMemory {
	memory: ProjectMemory;
	score: number;
	reasons: string[];
}

export interface PruneCandidate {
	id: string;
	title: string;
	category: MemoryCategory;
	status: MemoryStatus;
	reason: string;
}

export interface AddMemoryResult {
	memory: ProjectMemory;
	merged: boolean;
	unchanged?: boolean;
	disputed?: boolean;
}

export class ProjectBrain {
	readonly path: string;
	readonly workspaceId: string;

	constructor(storeTasksPath: string, workspaceId?: string) {
		const dir = dirname(storeTasksPath);
		this.path = join(dir, "project-memory.json");
		this.workspaceId = workspaceId ?? digest(dir).slice(0, 16);
	}

	async load(): Promise<BrainData> {
		let corrupt = false;
		for (const filePath of [this.path, `${this.path}.bak`]) {
			let raw: string;
			try {
				raw = await readFile(filePath, "utf8");
			} catch (e) {
				if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
				throw e;
			}
			try {
				return decode(raw);
			} catch (e) {
				if (e instanceof FutureBrainVersion) throw e;
				corrupt = true;
			}
		}
		if (corrupt)
			throw Error(
				"Damaged OCPT project memory; preserve project-memory.json and backup for repair",
			);
		return {
			version: 1,
			workspaceId: this.workspaceId,
			memories: [],
		};
	}

	async list(): Promise<ProjectMemory[]> {
		const data = await this.load();
		return data.memories.toSorted(
			(a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
		);
	}

	private async write<T>(mutate: (data: BrainData) => T): Promise<T> {
		const directory = dirname(this.path);
		await mkdir(directory, { recursive: true, mode: 0o700 });
		const lockPath = join(directory, "project-memory.lock");
		let compromised = false;
		// Ensure a lock target exists separately from tasks.json directory lock to avoid contention
		await mkdir(lockPath, { recursive: true, mode: 0o700 });
		const release = await lockfile.lock(lockPath, {
			stale: 15000,
			retries: {
				retries: 40,
				minTimeout: 10,
				maxTimeout: 150,
				randomize: true,
			},
			onCompromised: () => {
				compromised = true;
			},
		});
		function check() {
			if (compromised) throw Error("Lost OCPT project memory lock");
		}
		try {
			const data = await this.load();
			const previous = encode(data);
			const empty = data.memories.length === 0;
			const result = mutate(data);
			const next = encode(brainFormat.parse(data));
			if (next !== previous) {
				await atomic(`${this.path}.bak`, empty ? next : previous, check);
				await atomic(this.path, next, check);
			}
			return result;
		} finally {
			await release();
		}
	}

	/**
	 * Add or safely merge a project memory entry.
	 * - Never promotes speculative or inference/specialist-only entries to verified.
	 * - Never overwrites a verified memory with a less reliable provisional observation.
	 * - Preserves contradictory claims as disputed rather than silently merging them.
	 * - Supports idempotent consolidation via consolidationKey.
	 */
	async add(
		raw: AddMemoryInput,
		opts: { workspaceDir?: string } = {},
	): Promise<AddMemoryResult> {
		const input = addMemoryInput.parse(raw);
		const now = new Date().toISOString();

		// Enrich fresh file evidence with contentHash when workspaceDir is available.
		// Never stamp current bytes onto a historical observation whose mtime is already newer.
		const nowMs = Date.now();
		const enrichedEvidence: MemoryEvidence[] = [];
		for (const ev of input.evidence) {
			const observedMs = Date.parse(ev.observedAt);
			const isFreshObservation =
				Number.isFinite(observedMs) && Math.abs(nowMs - observedMs) <= 5000;
			if (
				ev.type === "file" &&
				!ev.contentHash &&
				opts.workspaceDir &&
				isFreshObservation
			) {
				const contentHash = await fingerprintWorkspaceFile(
					opts.workspaceDir,
					ev.reference,
				);
				enrichedEvidence.push(contentHash ? { ...ev, contentHash } : ev);
			} else {
				enrichedEvidence.push(ev);
			}
		}

		const derivedFiles = [
			...new Set([
				...input.files,
				...enrichedEvidence
					.filter((e) => e.type === "file")
					.map((e) => e.reference),
			]),
		].slice(0, 16);
		const derivedSymbols = [
			...new Set([
				...input.symbols,
				...enrichedEvidence
					.filter((e) => e.type === "symbol")
					.map((e) => e.reference),
			]),
		].slice(0, 16);

		// Guardrail: verified status requires direct non-speculative evidence
		const status: MemoryStatus =
			input.status === "verified" && !hasDirectVerification(enrichedEvidence)
				? "provisional"
				: input.status;

		return this.write((data) => {
			// 1. Exact idempotent consolidation anchor match
			if (input.consolidationKey) {
				const anchored = data.memories.find(
					(m) => m.consolidationKey === input.consolidationKey,
				);
				if (anchored) {
					let changed = false;
					for (const ev of enrichedEvidence) {
						if (
							!anchored.evidence.some(
								(e) => e.type === ev.type && e.reference === ev.reference,
							)
						) {
							anchored.evidence.push(ev);
							changed = true;
						}
					}
					anchored.evidence = anchored.evidence.slice(-12);
					if (
						status === "verified" &&
						anchored.status === "provisional" &&
						hasDirectVerification(anchored.evidence)
					) {
						anchored.status = "verified";
						anchored.lastVerifiedAt = now;
						changed = true;
					}
					if (changed) {
						anchored.updatedAt = now;
						return { memory: anchored, merged: true, unchanged: false };
					}
					return { memory: anchored, merged: true, unchanged: true };
				}
			}

			// 2. Contradiction detection before deduplication: never merge opposing claims
			const contradictions = data.memories.filter((m) =>
				isContradictory(m, {
					category: input.category,
					title: input.title,
					content: input.content,
					files: derivedFiles,
					symbols: derivedSymbols,
					outcome: input.outcome,
					contradictsIds: input.contradictsIds,
				}),
			);

			if (contradictions.length > 0) {
				const contradictIds = [
					...new Set([
						...input.contradictsIds,
						...contradictions.map((c) => c.id),
					]),
				].slice(0, 12);
				const newId = `mem_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
				for (const other of contradictions) {
					if (!other.contradictsIds.includes(newId)) {
						other.contradictsIds = [...other.contradictsIds, newId].slice(-12);
					}
					if (other.status !== "rejected") {
						other.status = "disputed";
						other.updatedAt = now;
					}
				}
				const disputedMemory: ProjectMemory = projectMemorySchema.parse({
					id: newId,
					workspaceId: this.workspaceId,
					category: input.category,
					title: input.title,
					content: input.content,
					tags: [...new Set(input.tags)].slice(0, 16),
					evidence: enrichedEvidence,
					confidence: input.confidence,
					status: "disputed",
					outcome: input.outcome,
					sourceTaskId: input.sourceTaskId,
					consolidationKey: input.consolidationKey,
					files: derivedFiles,
					symbols: derivedSymbols,
					relatedIds: [...new Set(input.relatedIds)].slice(0, 12),
					contradictsIds: contradictIds,
					createdAt: now,
					updatedAt: now,
					accessCount: 0,
				});
				data.memories.push(disputedMemory);
				this.enforceCap(data);
				return { memory: disputedMemory, merged: false, disputed: true };
			}

			// 3. Safe deduplication (same category, same outcome, non-contradictory)
			const incomingTokens = new Set(
				tokenize(`${input.title} ${input.content}`),
			);
			const normTitle = input.title.toLowerCase().trim();
			const duplicate = data.memories.find((m) => {
				if (m.category !== input.category || m.status === "rejected")
					return false;
				if ((m.outcome ?? "fact") !== (input.outcome ?? "fact")) return false;
				if (m.title.toLowerCase().trim() === normTitle) return true;
				const existingTokens = new Set(tokenize(`${m.title} ${m.content}`));
				const sim = jaccard(incomingTokens, existingTokens);
				if (sim >= 0.72) return true;
				const fileOverlap = sharedNormalizedPaths(m.files, derivedFiles);
				return fileOverlap > 0 && sim >= 0.55;
			});

			if (duplicate) {
				const incomingWeaker =
					duplicate.status === "verified" && status === "provisional";
				if (!incomingWeaker) {
					duplicate.content =
						input.content.length >= duplicate.content.length
							? input.content
							: duplicate.content;
					duplicate.confidence = Math.max(
						duplicate.confidence,
						input.confidence,
					);
				}
				duplicate.tags = [...new Set([...duplicate.tags, ...input.tags])].slice(
					0,
					16,
				);
				duplicate.files = [
					...new Set([...duplicate.files, ...derivedFiles]),
				].slice(0, 16);
				duplicate.symbols = [
					...new Set([...duplicate.symbols, ...derivedSymbols]),
				].slice(0, 16);
				duplicate.relatedIds = [
					...new Set([...duplicate.relatedIds, ...input.relatedIds]),
				].slice(0, 12);
				for (const ev of enrichedEvidence) {
					if (
						!duplicate.evidence.some(
							(e) => e.type === ev.type && e.reference === ev.reference,
						)
					) {
						duplicate.evidence.push(ev);
					}
				}
				duplicate.evidence = duplicate.evidence.slice(-12);
				if (
					status === "verified" &&
					duplicate.status !== "disputed" &&
					hasDirectVerification(duplicate.evidence)
				) {
					duplicate.status = "verified";
					duplicate.staleReason = undefined;
					duplicate.lastVerifiedAt = now;
				}
				if (input.consolidationKey && !duplicate.consolidationKey) {
					duplicate.consolidationKey = input.consolidationKey;
				}
				if (input.sourceTaskId && !duplicate.sourceTaskId) {
					duplicate.sourceTaskId = input.sourceTaskId;
				}
				duplicate.updatedAt = now;
				return { memory: duplicate, merged: true };
			}

			// 4. Create new memory entry
			const memory: ProjectMemory = projectMemorySchema.parse({
				id: `mem_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
				workspaceId: this.workspaceId,
				category: input.category,
				title: input.title,
				content: input.content,
				tags: [...new Set(input.tags)].slice(0, 16),
				evidence: enrichedEvidence,
				confidence: input.confidence,
				status,
				outcome: input.outcome,
				sourceTaskId: input.sourceTaskId,
				consolidationKey: input.consolidationKey,
				files: derivedFiles,
				symbols: derivedSymbols,
				relatedIds: [...new Set(input.relatedIds)].slice(0, 12),
				contradictsIds: [...new Set(input.contradictsIds)].slice(0, 12),
				createdAt: now,
				updatedAt: now,
				lastVerifiedAt: status === "verified" ? now : undefined,
				accessCount: 0,
			});

			data.memories.push(memory);
			this.enforceCap(data);
			return { memory, merged: false };
		});
	}

	private enforceCap(data: BrainData) {
		if (data.memories.length <= MAX_MEMORIES) return;
		const priority = (m: ProjectMemory) => {
			const statusWeight =
				m.status === "rejected"
					? 0
					: m.status === "stale"
						? 1
						: m.status === "provisional"
							? 2
							: m.status === "disputed"
								? 3
								: 4;
			return statusWeight * 1000 + m.confidence * 100 + m.accessCount;
		};
		data.memories.sort((a, b) => priority(b) - priority(a));
		data.memories.length = MAX_MEMORIES;
	}

	async get(id: string): Promise<ProjectMemory | undefined> {
		const data = await this.load();
		return data.memories.find((m) => m.id === id);
	}

	async updateStatus(
		id: string,
		status: MemoryStatus,
		extraEvidence?: MemoryEvidence,
	): Promise<ProjectMemory> {
		return this.write((data) => {
			const m = data.memories.find((x) => x.id === id);
			if (!m) throw Error("Memory not found");
			const now = new Date().toISOString();
			if (extraEvidence) {
				m.evidence = [
					...m.evidence,
					memoryEvidenceSchema.parse(extraEvidence),
				].slice(-12);
			}
			if (status === "verified" && !hasDirectVerification(m.evidence)) {
				throw Error("Verified memory requires direct evidence");
			}
			m.status = status;
			if (status === "verified") {
				m.staleReason = undefined;
				m.lastVerifiedAt = now;
			}
			m.updatedAt = now;
			return m;
		});
	}

	/**
	 * Resolve a contradiction between two memories with new supporting evidence.
	 * Preserves the superseded memory's history rather than deleting it.
	 */
	async resolveDispute(
		winnerId: string,
		supersededId: string,
		evidence: MemoryEvidence,
	): Promise<{ winner: ProjectMemory; superseded: ProjectMemory }> {
		const parsedEv = memoryEvidenceSchema.parse(evidence);
		return this.write((data) => {
			const winner = data.memories.find((m) => m.id === winnerId);
			const superseded = data.memories.find((m) => m.id === supersededId);
			if (!winner || !superseded) throw Error("Memory not found");
			const now = new Date().toISOString();
			winner.evidence = [...winner.evidence, parsedEv].slice(-12);
			winner.contradictsIds = winner.contradictsIds.filter(
				(x) => x !== supersededId,
			);
			winner.status = hasDirectVerification(winner.evidence)
				? "verified"
				: "provisional";
			if (winner.status === "verified") winner.lastVerifiedAt = now;
			winner.updatedAt = now;

			superseded.contradictsIds = superseded.contradictsIds.filter(
				(x) => x !== winnerId,
			);
			superseded.supersededBy = winnerId;
			superseded.status = "rejected";
			superseded.updatedAt = now;
			return { winner, superseded };
		});
	}

	async verify(
		id: string,
		workspaceDir?: string,
		note?: string,
	): Promise<ProjectMemory> {
		const existing = await this.get(id);
		if (!existing) throw Error("Memory not found");
		if (existing.status === "disputed") {
			throw Error("Resolve disputed memory before verifying it");
		}
		const refreshedFingerprints = new Map<number, string>();
		if (workspaceDir) {
			for (let i = 0; i < existing.evidence.length; i++) {
				const ev = existing.evidence[i];
				if (ev?.type !== "file") continue;
				const fp = await fingerprintWorkspaceFile(workspaceDir, ev.reference);
				if (!fp) {
					throw Error(`Referenced file missing: ${ev.reference}`);
				}
				refreshedFingerprints.set(i, fp);
			}
		}
		return this.write((data) => {
			const m = data.memories.find((x) => x.id === id);
			if (!m) throw Error("Memory not found");
			const now = new Date().toISOString();
			for (const [idx, fp] of refreshedFingerprints) {
				const ev = m.evidence[idx];
				if (ev) {
					ev.contentHash = fp;
					ev.observedAt = now;
				}
			}
			if (!hasDirectVerification(m.evidence) || note) {
				m.evidence = [
					...m.evidence,
					memoryEvidenceSchema.parse({
						type: "user",
						reference: note?.trim() || "Re-verified against current workspace",
						provenance: "user",
						observedAt: now,
					}),
				].slice(-12);
			}
			m.status = "verified";
			m.staleReason = undefined;
			m.lastVerifiedAt = now;
			m.updatedAt = now;
			return m;
		});
	}

	async forget(id: string): Promise<boolean> {
		return this.write((data) => {
			const before = data.memories.length;
			data.memories = data.memories.filter((m) => m.id !== id);
			if (data.memories.length < before) {
				for (const m of data.memories) {
					m.contradictsIds = m.contradictsIds.filter((x) => x !== id);
					m.relatedIds = m.relatedIds.filter((x) => x !== id);
				}
			}
			return data.memories.length < before;
		});
	}

	/**
	 * Context-aware deterministic retrieval without external embeddings or vector DBs.
	 * Scores objective/query relevance, constraints, hypotheses, open questions, failures,
	 * files, symbols, category relevance, trustworthiness, confidence, and freshness.
	 */
	async search(
		query: string,
		opts: SearchOptions = {},
	): Promise<ScoredMemory[]> {
		const data = await this.load();
		const limit = Math.max(1, Math.min(20, opts.limit ?? 6));
		const qLower = query.toLowerCase().trim();
		const qTokens = new Set(tokenize(query));
		const constraintTokens = new Set(
			tokenize((opts.constraints ?? []).join(" ")),
		);
		const hypothesisTokens = new Set(
			tokenize((opts.hypotheses ?? []).join(" ")),
		);
		const questionTokens = new Set(
			tokenize((opts.openQuestions ?? []).join(" ")),
		);
		const discoveryTokens = new Set(
			tokenize((opts.discoveries ?? []).join(" ")),
		);
		const failureTokens = new Set(tokenize((opts.failures ?? []).join(" ")));
		const fileSet = new Set((opts.files ?? []).map(normalizePath));
		const symbolSet = new Set((opts.symbols ?? []).map((s) => s.toLowerCase()));
		const includeDisputed = opts.includeDisputed ?? true;
		const now = Date.now();

		const hasContextSignals =
			Boolean(qLower) ||
			qTokens.size > 0 ||
			constraintTokens.size > 0 ||
			hypothesisTokens.size > 0 ||
			questionTokens.size > 0 ||
			discoveryTokens.size > 0 ||
			failureTokens.size > 0 ||
			fileSet.size > 0 ||
			symbolSet.size > 0;

		const scored: ScoredMemory[] = [];
		for (const m of data.memories) {
			if (opts.status) {
				if (m.status !== opts.status) continue;
			} else {
				if (!opts.includeRejected && m.status === "rejected") continue;
				if (!opts.includeStale && m.status === "stale") continue;
				if (!includeDisputed && m.status === "disputed") continue;
			}
			if (opts.category && m.category !== opts.category) continue;
			if (opts.categories?.length && !opts.categories.includes(m.category))
				continue;

			let score = 0;
			const reasons: string[] = [];
			const haystack = `${m.title} ${m.content}`.toLowerCase();
			const mTokens = new Set(
				tokenize(
					`${m.title} ${m.content} ${m.tags.join(" ")} ${m.files.join(" ")} ${m.symbols.join(" ")}`,
				),
			);

			if (qLower && haystack.includes(qLower)) {
				score += 4.2;
				reasons.push("exact phrase");
			}

			if (qTokens.size > 0) {
				let hits = 0;
				for (const tok of qTokens) if (mTokens.has(tok)) hits++;
				if (hits > 0) {
					score += (hits / qTokens.size) * 3.8;
					reasons.push(`${hits}/${qTokens.size} objective keywords`);
				}
			}

			const scoreSecondary = (
				tokens: Set<string>,
				weight: number,
				label: string,
			) => {
				if (!tokens.size) return;
				let hits = 0;
				for (const tok of tokens) if (mTokens.has(tok)) hits++;
				if (hits > 0) {
					score += Math.min(weight, (hits / Math.min(tokens.size, 8)) * weight);
					reasons.push(label);
				}
			};

			scoreSecondary(constraintTokens, 2.2, "constraint match");
			scoreSecondary(hypothesisTokens, 2.0, "hypothesis match");
			scoreSecondary(questionTokens, 1.8, "open question match");
			scoreSecondary(discoveryTokens, 1.4, "discovery match");
			scoreSecondary(failureTokens, 2.2, "prior failure match");

			for (const tag of m.tags) {
				const low = tag.toLowerCase();
				if (qTokens.has(low) || (qLower && low === qLower)) {
					score += 1.5;
					reasons.push(`tag:${tag}`);
				}
			}

			// File and symbol matching across both dedicated fields and evidence
			const allFiles = [
				...m.files,
				...m.evidence.filter((e) => e.type === "file").map((e) => e.reference),
			];
			const allSymbols = [
				...m.symbols,
				...m.evidence
					.filter((e) => e.type === "symbol")
					.map((e) => e.reference),
			];

			if (fileSet.size > 0) {
				const matched = new Set<string>();
				for (const refRaw of allFiles) {
					const ref = normalizePath(refRaw);
					for (const f of fileSet) {
						if (
							ref === f ||
							ref.endsWith(`/${f}`) ||
							f.endsWith(`/${ref}`) ||
							ref.endsWith(f) ||
							f.endsWith(ref)
						) {
							if (!matched.has(refRaw)) {
								matched.add(refRaw);
								score += 3.2;
								reasons.push(`file:${refRaw}`);
							}
						}
					}
				}
			}

			if (symbolSet.size > 0) {
				for (const sym of allSymbols) {
					if (symbolSet.has(sym.toLowerCase())) {
						score += 3.0;
						reasons.push(`symbol:${sym}`);
					}
				}
			}

			if (opts.sourceTaskId && m.sourceTaskId === opts.sourceTaskId) {
				score += 1.2;
				reasons.push("same task");
			}

			if (!hasContextSignals) {
				score += 1;
			}
			// Require actual topical relevance when context signals were supplied
			if (score <= 0) continue;

			// Category boost for high-leverage constraints, architecture, decisions, and rejected lessons
			if (m.category === "constraint" || m.category === "decision") {
				score += 0.5;
			} else if (
				m.category === "architecture" ||
				m.category === "known_issue"
			) {
				score += 0.35;
			} else if (m.outcome === "rejected" && failureTokens.size > 0) {
				score += 0.8;
				reasons.push("avoids rejected approach");
			}

			// Status & freshness multipliers
			if (m.status === "verified") score *= 1.3;
			else if (m.status === "disputed") {
				score *= 0.9;
				reasons.push("disputed");
			} else if (m.status === "stale") {
				score *= 0.6;
				reasons.push("stale");
			} else if (m.status === "rejected") {
				score *= 0.25;
			}

			// Confidence & recency tie-breakers
			score += m.confidence * 0.8;
			const ageDays = Math.max(
				0,
				(now - Date.parse(m.updatedAt)) / (1000 * 60 * 60 * 24),
			);
			score += Math.max(0, 0.4 - ageDays * 0.01);

			scored.push({ memory: m, score, reasons });
		}

		scored.sort((a, b) => b.score - a.score);
		const top = scored.slice(0, limit);

		if (top.length > 0 && opts.trackAccess !== false) {
			const ids = new Set(top.map((x) => x.memory.id));
			await this.write((d) => {
				for (const m of d.memories) {
					if (ids.has(m.id)) m.accessCount++;
				}
			}).catch(() => {});
		}
		return top;
	}

	/**
	 * Detect stale memories whose file evidence was removed or modified since observation.
	 * Prefers content hash comparison when available, falling back conservatively to mtime.
	 */
	async checkStaleness(workspaceDir: string): Promise<string[]> {
		const data = await this.load();
		const staleReasons = new Map<string, string>();
		const root = resolve(workspaceDir);

		for (const m of data.memories) {
			if (m.status === "stale" || m.status === "rejected") continue;
			for (const ev of m.evidence) {
				if (ev.type !== "file") continue;
				const target = isAbsolute(ev.reference)
					? ev.reference
					: resolve(root, ev.reference);
				try {
					const info = await stat(target);
					if (ev.contentHash) {
						const currentHash = await fingerprintWorkspaceFile(
							root,
							ev.reference,
						);
						if (!currentHash || currentHash !== ev.contentHash) {
							staleReasons.set(m.id, `File content changed: ${ev.reference}`);
							break;
						}
					} else {
						const observedMs = Date.parse(ev.observedAt);
						if (
							Number.isFinite(observedMs) &&
							info.mtimeMs > observedMs + 1000
						) {
							staleReasons.set(
								m.id,
								`File modified since observation: ${ev.reference}`,
							);
							break;
						}
					}
				} catch {
					staleReasons.set(
						m.id,
						`Referenced file no longer exists: ${ev.reference}`,
					);
					break;
				}
			}
		}

		const staleIds = [...staleReasons.keys()];
		if (staleIds.length > 0) {
			await this.write((d) => {
				const now = new Date().toISOString();
				for (const m of d.memories) {
					const reason = staleReasons.get(m.id);
					if (reason && m.status !== "stale") {
						m.status = "stale";
						m.staleReason = reason;
						m.updatedAt = now;
					}
				}
			});
		}
		return staleIds;
	}

	private computePruneCandidates(memories: ProjectMemory[]): PruneCandidate[] {
		const candidates: PruneCandidate[] = [];
		const seenByCategory = new Map<string, ProjectMemory[]>();

		for (const m of memories) {
			if (m.status === "rejected") {
				candidates.push({
					id: m.id,
					title: m.title,
					category: m.category,
					status: m.status,
					reason: m.supersededBy
						? `Superseded by ${m.supersededBy}`
						: "Rejected entry",
				});
				continue;
			}
			if (m.status === "stale") {
				candidates.push({
					id: m.id,
					title: m.title,
					category: m.category,
					status: m.status,
					reason: m.staleReason
						? `Stale evidence — ${m.staleReason}`
						: "Stale evidence; revalidate or forget",
				});
				continue;
			}
			if (m.status === "disputed") {
				candidates.push({
					id: m.id,
					title: m.title,
					category: m.category,
					status: m.status,
					reason: `Contradicts ${m.contradictsIds.join(", ") || "another memory"}; review required`,
				});
				continue;
			}
			if (
				m.status === "provisional" &&
				m.confidence < 0.35 &&
				m.accessCount === 0
			) {
				candidates.push({
					id: m.id,
					title: m.title,
					category: m.category,
					status: m.status,
					reason: "Low-confidence unused provisional entry",
				});
				continue;
			}
			const list = seenByCategory.get(m.category) ?? [];
			const mTokens = new Set(tokenize(`${m.title} ${m.content}`));
			const dup = list.find(
				(other) =>
					(other.outcome ?? "fact") === (m.outcome ?? "fact") &&
					!m.contradictsIds.includes(other.id) &&
					jaccard(
						mTokens,
						new Set(tokenize(`${other.title} ${other.content}`)),
					) >= 0.6,
			);
			if (dup) {
				candidates.push({
					id: m.id,
					title: m.title,
					category: m.category,
					status: m.status,
					reason: `Near-duplicate of ${dup.id}`,
				});
			} else {
				list.push(m);
				seenByCategory.set(m.category, list);
			}
		}
		return candidates;
	}

	/**
	 * Identify stale, rejected, disputed, low-value, or near-duplicate entries for review.
	 * Never silently deletes verified useful entries.
	 */
	async pruneCandidates(): Promise<PruneCandidate[]> {
		const data = await this.load();
		return this.computePruneCandidates(data.memories);
	}

	/**
	 * Remove safe prune candidates (rejected, stale, low-confidence unused provisional,
	 * near-duplicates). Disputed entries are skipped unless explicitly resolved.
	 */
	async pruneApply(): Promise<{ removed: string[]; skippedDisputed: number }> {
		return this.write((data) => {
			const candidates = this.computePruneCandidates(data.memories);
			const removable = new Set(
				candidates.filter((c) => c.status !== "disputed").map((c) => c.id),
			);
			const skippedDisputed = candidates.filter(
				(c) => c.status === "disputed",
			).length;
			if (removable.size === 0) {
				return { removed: [], skippedDisputed };
			}
			data.memories = data.memories.filter((m) => !removable.has(m.id));
			for (const m of data.memories) {
				m.contradictsIds = m.contradictsIds.filter((x) => !removable.has(x));
				m.relatedIds = m.relatedIds.filter((x) => !removable.has(x));
			}
			return { removed: [...removable], skippedDisputed };
		});
	}

	private computeStats(memories: ProjectMemory[], recentLimit = 8) {
		const byCategory: Partial<Record<MemoryCategory, number>> = {};
		const byStatus: Partial<Record<MemoryStatus, number>> = {};
		for (const m of memories) {
			byCategory[m.category] = (byCategory[m.category] ?? 0) + 1;
			byStatus[m.status] = (byStatus[m.status] ?? 0) + 1;
		}
		return {
			total: memories.length,
			limit: MAX_MEMORIES,
			byCategory,
			byStatus,
			recent: memories
				.toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
				.slice(0, recentLimit),
		};
	}

	async stats() {
		const data = await this.load();
		return this.computeStats(data.memories, 8);
	}

	/**
	 * Single-read snapshot for Mission Control inspection (no accessCount mutation).
	 */
	async inspectSnapshot(limit = 48): Promise<BrainSnapshot> {
		const data = await this.load();
		const s = this.computeStats(data.memories, limit);
		const pruneCount = this.computePruneCandidates(data.memories).length;
		return { ...s, pruneCount };
	}
}
