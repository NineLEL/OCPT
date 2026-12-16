import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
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

export const memoryEvidenceSchema = z.strictObject({
	type: memoryEvidenceType,
	reference: fact,
	observedAt: z.string().min(1).max(64),
	revision: z.string().min(1).max(128).optional(),
});
export type MemoryEvidence = z.infer<typeof memoryEvidenceSchema>;

export const projectMemorySchema = z.strictObject({
	id: z.string().min(1).max(64),
	workspaceId: z.string().min(1).max(128),
	category: memoryCategory,
	title: fact,
	content: fact,
	tags: z.array(z.string().trim().min(1).max(48)).max(16),
	evidence: z.array(memoryEvidenceSchema).max(12),
	confidence: z.number().min(0).max(1),
	status: memoryStatus,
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
});
export type AddMemoryInput = z.input<typeof addMemoryInput>;

const MAX_MEMORIES = 256;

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

function tokenize(text: string): string[] {
	return text
		.toLowerCase()
		.replace(/[^a-z0-9_./-]+/g, " ")
		.split(/\s+/)
		.filter((w) => w.length >= 2);
}

function jaccard(a: Set<string>, b: Set<string>): number {
	if (!a.size || !b.size) return 0;
	let intersection = 0;
	for (const x of a) if (b.has(x)) intersection++;
	return intersection / (a.size + b.size - intersection);
}

export interface SearchOptions {
	limit?: number;
	category?: MemoryCategory;
	files?: string[];
	symbols?: string[];
	includeRejected?: boolean;
	includeStale?: boolean;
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
	 * Add or merge a project memory entry.
	 * Never promotes speculative (no-evidence) entries directly to verified.
	 */
	async add(
		raw: AddMemoryInput,
	): Promise<{ memory: ProjectMemory; merged: boolean }> {
		const input = addMemoryInput.parse(raw);
		const now = new Date().toISOString();
		// Guardrail: verified status requires at least one concrete evidence reference
		const status: MemoryStatus =
			input.status === "verified" && input.evidence.length === 0
				? "provisional"
				: input.status;

		return this.write((data) => {
			const incomingTokens = new Set(
				tokenize(`${input.title} ${input.content}`),
			);
			const normTitle = input.title.toLowerCase().trim();
			const duplicate = data.memories.find((m) => {
				if (m.category !== input.category || m.status === "rejected")
					return false;
				if (m.title.toLowerCase().trim() === normTitle) return true;
				const existingTokens = new Set(tokenize(`${m.title} ${m.content}`));
				return jaccard(incomingTokens, existingTokens) >= 0.72;
			});

			if (duplicate) {
				duplicate.content =
					input.content.length >= duplicate.content.length
						? input.content
						: duplicate.content;
				const mergedTags = new Set([...duplicate.tags, ...input.tags]);
				duplicate.tags = [...mergedTags].slice(0, 16);
				for (const ev of input.evidence) {
					if (
						!duplicate.evidence.some(
							(e) => e.type === ev.type && e.reference === ev.reference,
						)
					) {
						duplicate.evidence.push(ev);
					}
				}
				duplicate.evidence = duplicate.evidence.slice(-12);
				duplicate.confidence = Math.max(duplicate.confidence, input.confidence);
				if (status === "verified" && duplicate.evidence.length > 0) {
					duplicate.status = "verified";
					duplicate.lastVerifiedAt = now;
				}
				duplicate.updatedAt = now;
				return { memory: duplicate, merged: true };
			}

			const memory: ProjectMemory = projectMemorySchema.parse({
				id: `mem_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
				workspaceId: this.workspaceId,
				category: input.category,
				title: input.title,
				content: input.content,
				tags: [...new Set(input.tags)].slice(0, 16),
				evidence: input.evidence,
				confidence: input.confidence,
				status,
				createdAt: now,
				updatedAt: now,
				lastVerifiedAt: status === "verified" ? now : undefined,
				accessCount: 0,
			});

			data.memories.push(memory);
			// Enforce bounded storage: evict lowest-value rejected/stale/old provisional entries
			if (data.memories.length > MAX_MEMORIES) {
				const priority = (m: ProjectMemory) => {
					const statusWeight =
						m.status === "rejected"
							? 0
							: m.status === "stale"
								? 1
								: m.status === "provisional"
									? 2
									: 3;
					return statusWeight * 1000 + m.confidence * 100 + m.accessCount;
				};
				data.memories.sort((a, b) => priority(b) - priority(a));
				data.memories.length = MAX_MEMORIES;
			}
			return { memory, merged: false };
		});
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
			if (status === "verified" && m.evidence.length === 0) {
				throw Error("Verified memory requires evidence");
			}
			m.status = status;
			m.updatedAt = now;
			if (status === "verified") m.lastVerifiedAt = now;
			return m;
		});
	}

	async forget(id: string): Promise<boolean> {
		return this.write((data) => {
			const before = data.memories.length;
			data.memories = data.memories.filter((m) => m.id !== id);
			return data.memories.length < before;
		});
	}

	/**
	 * Local bounded retrieval without external embeddings or vector DBs.
	 * Scores exact terminology, keyword overlap, tags, file paths, symbols, category, recency, confidence, and freshness.
	 */
	async search(
		query: string,
		opts: SearchOptions = {},
	): Promise<ScoredMemory[]> {
		const data = await this.load();
		const limit = Math.max(1, Math.min(20, opts.limit ?? 6));
		const qLower = query.toLowerCase().trim();
		const qTokens = new Set(tokenize(query));
		const fileSet = new Set(
			(opts.files ?? []).map((f) => f.replaceAll("\\", "/").toLowerCase()),
		);
		const symbolSet = new Set((opts.symbols ?? []).map((s) => s.toLowerCase()));
		const now = Date.now();

		const scored: ScoredMemory[] = [];
		for (const m of data.memories) {
			if (!opts.includeRejected && m.status === "rejected") continue;
			if (!opts.includeStale && m.status === "stale") continue;
			if (opts.category && m.category !== opts.category) continue;

			let score = 0;
			const reasons: string[] = [];
			const haystack = `${m.title} ${m.content}`.toLowerCase();

			if (qLower && haystack.includes(qLower)) {
				score += 4;
				reasons.push("exact phrase");
			}

			if (qTokens.size > 0) {
				const mTokens = new Set(
					tokenize(`${m.title} ${m.content} ${m.tags.join(" ")}`),
				);
				let hits = 0;
				for (const tok of qTokens) if (mTokens.has(tok)) hits++;
				if (hits > 0) {
					score += (hits / qTokens.size) * 3.5;
					reasons.push(`${hits}/${qTokens.size} keywords`);
				}
			}

			for (const tag of m.tags) {
				if (
					qTokens.has(tag.toLowerCase()) ||
					(qLower && tag.toLowerCase() === qLower)
				) {
					score += 1.5;
					reasons.push(`tag:${tag}`);
				}
			}

			for (const ev of m.evidence) {
				const ref = ev.reference.replaceAll("\\", "/").toLowerCase();
				if (ev.type === "file" && fileSet.size > 0) {
					for (const f of fileSet) {
						if (ref.endsWith(f) || f.endsWith(ref)) {
							score += 3;
							reasons.push(`file:${ev.reference}`);
						}
					}
				}
				if (ev.type === "symbol" && symbolSet.has(ref)) {
					score += 3;
					reasons.push(`symbol:${ev.reference}`);
				}
			}

			// If query was empty (e.g., listing recent relevant memories), rank by status + recency + confidence
			if (!qLower && !fileSet.size && !symbolSet.size) {
				score += 1;
			}
			if (score <= 0) continue;

			// Status & freshness adjustments
			if (m.status === "verified") score *= 1.3;
			else if (m.status === "stale") score *= 0.65;
			else if (m.status === "rejected") score *= 0.2;

			// Confidence & recency tie-breakers
			score += m.confidence * 0.8;
			const ageDays = Math.max(
				0,
				(now - Date.parse(m.updatedAt)) / (1000 * 60 * 60 * 24),
			);
			score += Math.max(0, 0.5 - ageDays * 0.01);

			scored.push({ memory: m, score, reasons });
		}

		scored.sort((a, b) => b.score - a.score);
		const top = scored.slice(0, limit);

		if (top.length > 0) {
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
	 * Detect potentially stale memories whose file evidence was modified or removed since observation.
	 */
	async checkStaleness(workspaceDir: string): Promise<string[]> {
		const data = await this.load();
		const staleIds: string[] = [];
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
					const observedMs = Date.parse(ev.observedAt);
					if (Number.isFinite(observedMs) && info.mtimeMs > observedMs + 1000) {
						staleIds.push(m.id);
						break;
					}
				} catch {
					// Referenced file no longer exists
					staleIds.push(m.id);
					break;
				}
			}
		}

		if (staleIds.length > 0) {
			const idSet = new Set(staleIds);
			await this.write((d) => {
				const now = new Date().toISOString();
				for (const m of d.memories) {
					if (idSet.has(m.id) && m.status !== "stale") {
						m.status = "stale";
						m.updatedAt = now;
					}
				}
			});
		}
		return staleIds;
	}

	/**
	 * Identify stale, rejected, low-value, or near-duplicate entries for review.
	 * Never silently deletes verified useful entries.
	 */
	async pruneCandidates(): Promise<PruneCandidate[]> {
		const data = await this.load();
		const candidates: PruneCandidate[] = [];
		const seenByCategory = new Map<string, ProjectMemory[]>();

		for (const m of data.memories) {
			if (m.status === "rejected") {
				candidates.push({
					id: m.id,
					title: m.title,
					category: m.category,
					status: m.status,
					reason: "Rejected entry",
				});
				continue;
			}
			if (m.status === "stale") {
				candidates.push({
					id: m.id,
					title: m.title,
					category: m.category,
					status: m.status,
					reason: "Stale evidence; revalidate or forget",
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

	async stats() {
		const data = await this.load();
		const byCategory: Partial<Record<MemoryCategory, number>> = {};
		const byStatus: Partial<Record<MemoryStatus, number>> = {};
		for (const m of data.memories) {
			byCategory[m.category] = (byCategory[m.category] ?? 0) + 1;
			byStatus[m.status] = (byStatus[m.status] ?? 0) + 1;
		}
		return {
			total: data.memories.length,
			limit: MAX_MEMORIES,
			byCategory,
			byStatus,
			recent: data.memories
				.toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
				.slice(0, 8),
		};
	}
}
