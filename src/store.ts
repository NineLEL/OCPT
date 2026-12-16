import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import lockfile from "proper-lockfile";
import { z } from "zod";
import {
	covered,
	digest,
	invalidate,
	rest,
	schema,
	terminal,
	type Task,
} from "./state.js";

const format = z
	.strictObject({ version: z.literal(3), tasks: z.array(schema) })
	.superRefine(({ tasks }, ctx) => {
		const owners = new Set<string>(),
			ids = new Set<string>();
		for (const t of tasks) {
			if (
				ids.has(t.id) ||
				(!terminal(t) && owners.has(t.session)) ||
				Boolean(t.waiting) !== ["WAITING", "BLOCKED"].includes(t.status) ||
				(t.status === "COMPLETED" && !covered(t)) ||
				t.plan.some((s, i) => s.depends.some((d) => d >= i))
			) {
				ctx.addIssue({ code: "custom", message: "Inconsistent task state" });
			}
			ids.add(t.id);
			if (!terminal(t)) owners.add(t.session);
		}
	});
type Data = z.infer<typeof format>;
class FutureVersion extends Error {}
function decode(raw: string): Data {
	const value = JSON.parse(raw);
	if (value?.version > 3)
		throw new FutureVersion("Upgrade OCPT before opening this workspace");
	if (value?.version === 1) {
		// Preview format: task array without per-task activation log or wake fields.
		for (const t of value.tasks) {
			t.activations ??= [];
			t.recovery.scheduled ??= null;
			t.recovery.wakeAt ??= null;
		}
		value.version = 2;
	} else if (value?.checksum !== digest(JSON.stringify(value.tasks)))
		throw Error("Checksum mismatch");
	// v3 adds optional spec, planning metadata, observed usage, cognitive state, and delegation records.
	// Parse defaults after validating the old checksum.
	return format.parse({
		version: value.version === 2 ? 3 : value.version,
		tasks: value.tasks,
	});
}
function encode(data: Data) {
	return JSON.stringify({
		...data,
		checksum: digest(JSON.stringify(data.tasks)),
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
export function current(tasks: Task[], session: string) {
	return tasks.find((t) => t.session === session && !terminal(t));
}
export class Store {
	readonly path: string;
	readonly archivePath: string;
	constructor(
		directory: string,
		workspace = "",
		root = join(homedir(), ".ocpt"),
	) {
		const path = resolve(directory);
		const dir = join(
			root,
			digest(
				JSON.stringify([
					process.platform === "win32" ? path.toLowerCase() : path,
					workspace,
				]),
			),
		);
		this.path = join(dir, "tasks.json");
		this.archivePath = join(dir, "tasks.archive.json");
	}
	async load() {
		let corrupt = false;
		for (const path of [this.path, `${this.path}.bak`]) {
			let raw: string;
			try {
				raw = await readFile(path, "utf8");
			} catch (e) {
				if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
				throw e;
			}
			try {
				const data = decode(raw);
				if (path !== this.path) {
					for (const t of data.tasks)
						if (!terminal(t)) {
							invalidate(t);
							t.recovery.uncertain = true;
							rest(
								t,
								"Recovered backup; inspect workspace before resuming",
								undefined,
								true,
							);
						}
				}
				return data;
			} catch (e) {
				if (e instanceof FutureVersion) throw e;
				corrupt = true;
			}
		}
		if (corrupt)
			throw Error(
				"Damaged OCPT state; preserve tasks.json and backup for repair",
			);
		return { version: 3 as const, tasks: [] as Task[] };
	}
	async write<T>(mutate: (tasks: Task[]) => T): Promise<T> {
		const directory = join(this.path, "..");
		await mkdir(directory, { recursive: true, mode: 0o700 });
		let compromised = false;
		const release = await lockfile.lock(directory, {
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
			if (compromised) throw Error("Lost OCPT workspace lock");
		}
		try {
			const data = await this.load(),
				previous = encode(data),
				empty = data.tasks.length === 0;
			const result = mutate(data.tasks);
			const next = encode(format.parse(data));
			if (next !== previous) {
				await atomic(`${this.path}.bak`, empty ? next : previous, check);
				await atomic(this.path, next, check);
			}
			return result;
		} finally {
			await release();
		}
	}
	async loadArchive(): Promise<Task[]> {
		try {
			const raw = await readFile(this.archivePath, "utf8");
			return decode(raw).tasks;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
			throw e;
		}
	}
	async archiveTerminal(
		keepRecent = 30,
	): Promise<{ archived: number; remaining: number }> {
		const directory = join(this.path, "..");
		await mkdir(directory, { recursive: true, mode: 0o700 });
		let compromised = false;
		const release = await lockfile.lock(directory, {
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
			if (compromised) throw Error("Lost OCPT workspace lock");
		}
		try {
			const data = await this.load();
			const open = data.tasks.filter((t) => !terminal(t));
			const closed = data.tasks
				.filter((t) => terminal(t))
				.toSorted((a, b) => b.updated - a.updated);
			const keep = closed.slice(0, keepRecent);
			const toArchive = closed.slice(keepRecent);
			if (!toArchive.length) {
				return { archived: 0, remaining: data.tasks.length };
			}
			const existingArchive = await this.loadArchive().catch(
				() => [] as Task[],
			);
			const seenIds = new Set(existingArchive.map((t) => t.id));
			const mergedArchive: Data = {
				version: 3,
				tasks: [
					...existingArchive,
					...toArchive.filter((t) => !seenIds.has(t.id)),
				],
			};
			const previous = encode(data);
			const nextData: Data = { version: 3, tasks: [...open, ...keep] };
			const next = encode(format.parse(nextData));
			await atomic(
				this.archivePath,
				encode(format.parse(mergedArchive)),
				check,
			);
			await atomic(`${this.path}.bak`, previous, check);
			await atomic(this.path, next, check);
			return { archived: toArchive.length, remaining: nextData.tasks.length };
		} finally {
			await release();
		}
	}
	async change(session: string, fn: (t: Task) => void, expected?: string) {
		return this.write((tasks) => {
			const t = current(tasks, session);
			if (!t || (expected && t.id !== expected))
				throw Error("Task no longer attached");
			t.updated = Date.now();
			t.revision++;
			fn(t);
			return t;
		});
	}
}
