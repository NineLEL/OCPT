import assert from "node:assert/strict";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ProjectBrain } from "../dist/brain.js";
import { Store } from "../dist/store.js";

async function tempBrain(t) {
	const dir = await mkdtemp(join(tmpdir(), "ocpt-brain-"));
	t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
	const store = new Store(dir, "ws-a", dir);
	return { dir, store, brain: new ProjectBrain(store.path) };
}

test("Project Brain stores, retrieves, deduplicates, and enforces evidence for verified status", async (t) => {
	const { brain } = await tempBrain(t);
	const now = new Date().toISOString();

	// Speculative entry without evidence cannot be saved as verified
	const spec = await brain.add({
		category: "architecture",
		title: "Auth service owns JWT signing",
		content: "All JWT signing happens inside src/auth/signer.ts",
		tags: ["auth", "jwt"],
		status: "verified",
	});
	assert.equal(spec.memory.status, "provisional");
	assert.equal(spec.merged, false);

	// Adding duplicate with evidence merges and upgrades to verified
	const merged = await brain.add({
		category: "architecture",
		title: "Auth service owns JWT signing",
		content:
			"All JWT signing and rotation happens inside src/auth/signer.ts with RS256 keys",
		tags: ["security"],
		evidence: [
			{ type: "file", reference: "src/auth/signer.ts", observedAt: now },
		],
		confidence: 0.9,
		status: "verified",
	});
	assert.equal(merged.merged, true);
	assert.equal(merged.memory.id, spec.memory.id);
	assert.equal(merged.memory.status, "verified");
	assert.ok(merged.memory.tags.includes("jwt"));
	assert.ok(merged.memory.tags.includes("security"));

	// Add unrelated entry
	await brain.add({
		category: "testing",
		title: "Checkout tests need local SQLite",
		content: "Run tests with SQLITE_MEMORY=1 to avoid disk locks",
		tags: ["sqlite", "checkout"],
		evidence: [
			{ type: "test", reference: "test/checkout.test.mjs", observedAt: now },
		],
		confidence: 0.8,
		status: "verified",
	});

	const hits = await brain.search("JWT signing auth", {
		files: ["src/auth/signer.ts"],
		limit: 5,
	});
	assert.equal(hits.length, 1);
	assert.equal(hits[0].memory.id, spec.memory.id);
	assert.ok(hits[0].reasons.some((r) => r.startsWith("file:")));

	// Secret filtering
	await assert.rejects(
		brain.add({
			category: "environment",
			title: "Prod token",
			content: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abcdef",
		}),
		/Remove credentials/,
	);
});

test("Project Brain detects stale file evidence, identifies prune candidates, and isolates workspaces", async (t) => {
	const { dir, brain } = await tempBrain(t);
	const file = join(dir, "module.ts");
	await writeFile(file, "export const v = 1;\n");

	const past = new Date(Date.now() - 60_000).toISOString();
	const added = await brain.add({
		category: "dependency",
		title: "Module A depends on Module B",
		content: "module.ts imports helper from b.ts",
		evidence: [{ type: "file", reference: "module.ts", observedAt: past }],
		status: "verified",
	});

	// Touch file with newer timestamp -> checkStaleness marks it stale
	const future = new Date(Date.now() + 5_000);
	await utimes(file, future, future);
	const staleIds = await brain.checkStaleness(dir);
	assert.deepEqual(staleIds, [added.memory.id]);

	const loaded = await brain.get(added.memory.id);
	assert.equal(loaded?.status, "stale");

	const candidates = await brain.pruneCandidates();
	assert.equal(candidates.length, 1);
	assert.equal(candidates[0].id, added.memory.id);

	// Workspace isolation: another workspace in the same root cannot see ws-a memories
	const otherStore = new Store(dir, "ws-b", dir);
	const otherBrain = new ProjectBrain(otherStore.path);
	assert.equal((await otherBrain.stats()).total, 0);

	// Forget removes the entry
	assert.equal(await brain.forget(added.memory.id), true);
	assert.equal((await brain.stats()).total, 0);
});

test("Project Brain recovers from backup when primary file is corrupted", async (t) => {
	const { brain } = await tempBrain(t);
	await brain.add({
		category: "convention",
		title: "Use repository layer",
		content: "Database queries must go through repositories",
		tags: ["db"],
	});
	await brain.add({
		category: "lesson",
		title: "Avoid sync IO in hooks",
		content: "Use async fs/promises in runtime hooks",
	});
	// Corrupt primary file; backup holds prior valid state
	await writeFile(brain.path, "{corrupt json");
	const recovered = await brain.load();
	assert.equal(recovered.memories.length, 1);
	assert.equal(recovered.memories[0].title, "Use repository layer");
});
