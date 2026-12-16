import assert from "node:assert/strict";
import test from "node:test";
import {
	activeStages,
	applyCognitiveUpdate,
	classifyComplexity,
	createCognitiveState,
	critiqueChecklist,
	effectiveDepth,
	hypothesisSummary,
} from "../dist/cognitive.js";
import { options } from "../dist/config.js";
import { diagnose } from "../dist/diagnostics.js";
import { Metrics } from "../dist/observe.js";
import { create, update } from "../dist/state.js";

test("complexity classification adapts to signals rather than text length alone", () => {
	const trivial = classifyComplexity({
		objective: "Rename internal variable foo to bar",
		criteria: ["Rename internal variable foo to bar"],
		constraints: [],
		exclusions: [],
	});
	assert.equal(trivial.level, "trivial");

	const longSimple = classifyComplexity({
		objective: `Fix typo in documentation paragraph ${"word ".repeat(30)}`,
		criteria: ["Fix typo"],
		constraints: [],
		exclusions: [],
	});
	assert.equal(longSimple.level, "trivial");

	const moderate = classifyComplexity({
		objective: "Investigate invoice rounding behavior",
		criteria: ["Rounding matches cents", "Unit tests pass"],
		constraints: ["Keep public API"],
		exclusions: [],
	});
	assert.equal(moderate.level, "moderate");

	const complex = classifyComplexity({
		objective: "Refactor persistence lifecycle across modules",
		criteria: ["Migrations work", "Recovery passes", "Tests pass"],
		constraints: ["Backward compatible", "No extra deps"],
		exclusions: [],
		specSections: 4,
	});
	assert.ok(["complex", "critical"].includes(complex.level));

	const critical = classifyComplexity({
		objective:
			"Fix authentication permission boundary race condition in production migration",
		criteria: ["No bypass", "No data loss", "Regression tests", "Audit clean"],
		constraints: ["Zero downtime", "Preserve tokens"],
		exclusions: [],
		priority: "high",
		failures: 2,
	});
	assert.equal(critical.level, "critical");
});

test("ThinkCycle skips unnecessary stages for trivial tasks and enables full cycle for complex tasks", () => {
	assert.deepEqual(activeStages("trivial", "deep", "auto", true), [
		"understanding",
		"executing",
		"verifying",
	]);
	assert.deepEqual(activeStages("complex", "deep", "off", true), [
		"understanding",
		"executing",
		"verifying",
	]);
	const full = activeStages("complex", "deep", "auto", true);
	assert.ok(full.includes("hypothesizing"));
	assert.ok(full.includes("challenging"));
	assert.ok(full.includes("consolidating"));

	const settings = options.parse({});
	assert.equal(
		effectiveDepth("trivial", "deep", settings.thinking),
		"balanced",
	);
	assert.equal(
		effectiveDepth("critical", "balanced", settings.thinking),
		"maximum",
	);
});

test("hypotheses, decisions, assumptions and secret rejection work in CognitiveState", () => {
	const settings = options.parse({ thinking: { maxHypotheses: 2 } });
	const cog = createCognitiveState(
		{
			objective: "Fix scene transition crash",
			criteria: ["No crash"],
			constraints: [],
			exclusions: [],
		},
		settings,
	);

	applyCognitiveUpdate(
		cog,
		{
			phase: "hypothesizing",
			hypothesis: {
				id: "H1",
				claim: "Scene resources are freed prematurely",
				confidence: 0.5,
				evidence: ["Crash reproduces on rapid switch"],
				status: "investigating",
			},
			assumption: {
				id: "A1",
				description: "Loader runs synchronously",
				status: "unverified",
			},
		},
		2,
	);
	applyCognitiveUpdate(
		cog,
		{
			hypothesis: {
				id: "H2",
				claim: "Persistent node retains invalid references",
				confidence: 0.85,
				evidence: ["Two systems share resource handle"],
				status: "confirmed",
			},
			decision: {
				id: "D1",
				choice: "Introduce reference-counted ownership",
				alternatives: ["Clone resource per scene"],
				rationale: "Avoids memory spikes while preventing dangling pointers",
				consequences: ["Requires explicit release on teardown"],
			},
			openQuestion: "Does audio bus share the same handle?",
			risk: "Double-free if teardown runs twice",
		},
		2,
	);

	// Reject H1 and add H3 -> H1 should be evicted first because maxHypotheses=2
	applyCognitiveUpdate(
		cog,
		{
			hypothesis: {
				id: "H1",
				claim: "Scene resources are freed prematurely",
				confidence: 0.1,
				evidence: ["Destructor runs after switch"],
				status: "rejected",
			},
		},
		2,
	);
	applyCognitiveUpdate(
		cog,
		{
			hypothesis: {
				id: "H3",
				claim: "Init runs before dependency ready",
				confidence: 0.3,
				evidence: [],
				status: "proposed",
			},
		},
		2,
	);

	assert.equal(cog.hypotheses.length, 2);
	assert.ok(cog.hypotheses.some((h) => h.id === "H2"));
	assert.ok(cog.hypotheses.some((h) => h.id === "H3"));
	assert.deepEqual(hypothesisSummary(cog), {
		total: 2,
		confirmed: 1,
		rejected: 0,
		unresolved: 1,
	});

	// Secret filtering must reject credentials in cognitive updates
	assert.throws(
		() =>
			applyCognitiveUpdate(cog, {
				nextAction: "Use api_key=sk-1234567890abcdef1234567890",
			}),
		/Remove credentials/,
	);

	// Critique checklist scales with complexity
	assert.ok(
		critiqueChecklist("critical", "maximum").length >
			critiqueChecklist("simple", "balanced").length,
	);
});

test("diagnostics detect repeated searches, reads, loops, failures, and verification gaps", () => {
	const settings = options.parse({});
	const task = create(
		"s",
		{ objective: "Diagnose state sync bug", criteria: ["Bug fixed"] },
		settings,
	);
	update(task, {
		plan: [{ label: "Fix bug", depends: [], risk: "low" }],
		done: 0,
	});
	task.failures = 1;

	const metrics = new Metrics();
	for (let i = 0; i < 3; i++) {
		metrics.observe({
			tool: "grep",
			id: `g${i}`,
			input: { pattern: "syncState" },
			status: "completed",
		});
	}

	const findings = diagnose(task, metrics, settings, { hasCodeGraph: true });
	const kinds = new Set(findings.map((f) => f.kind));
	assert.ok(kinds.has("repeated_search"));
	assert.ok(kinds.has("investigation_loop"));
	assert.ok(kinds.has("repeated_failure"));
	assert.ok(kinds.has("verification_gap"));
	assert.match(
		findings.find((f) => f.kind === "repeated_search")?.recommendation ?? "",
		/CodeGraph/,
	);
});
