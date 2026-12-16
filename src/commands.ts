import { z } from "zod";
import { memoryCategory } from "./brain.js";
import { nameOf } from "./capabilities/registry.js";
import { createCognitiveState, hypothesisSummary } from "./cognitive.js";
import { capability, mode, thinkingMode } from "./config.js";
import {
	detectConflicts,
	resolveDelegationConflict,
	roleContracts,
} from "./delegation.js";
import { consolidateExperience } from "./diagnostics.js";
import { type Runtime, wakeText } from "./runtime.js";
import {
	beginVerification,
	close,
	recordEvent,
	rest,
	resume,
	running,
	savePoint,
	terminal,
	verify,
} from "./state.js";
import { current } from "./store.js";
import {
	formatBrainJson,
	formatBrainMarkdown,
	formatTaskReport,
	parseBrainImport,
	readWorkspaceImport,
	writeWorkspaceExport,
} from "./export.js";
import {
	intake,
	IntakeError,
	specPage,
	amend,
	inspectSource,
	changedSource,
} from "./intake.js";
import { parseTemplatePrefix } from "./templates.js";
import { budgetStop } from "./usage.js";

import { describe, help, line, labels, usageReport } from "./presentation.js";
export async function command(r: Runtime, id: string, input: string) {
	const [op = "", ...args] = input.trim().split(/\s+/),
		arg = input.trim().slice(op.length).trim();
	const s = await r.restore(id),
		router = s.router;
	await s.metering;
	const active = () =>
		`Specialists: ${[...router.active.keys()].join(", ") || "none"} · Auto routing ${router.auto ? "on" : "off"}`;
	switch (op) {
		case "":
		case "help":
			return help;
		case "usage": {
			const task =
				s.task ??
				(await r.store.load()).tasks.findLast((t) => t.session === id);
			return usageReport(task, s.metrics, r.settings);
		}
		case "spec": {
			const t =
				s.task ??
				(await r.store.load()).tasks.findLast((task) => task.session === id);
			if (!t?.spec) return "No linked specification in this session.";
			if (arg === "check") {
				if (terminal(t))
					return "This task is closed. Start a new objective to import an updated source.";
				if (!(await inspectSource(r, id, t)))
					return t.spec.changed
						? "Source restored. Use /ocpt amend to accept the current contents."
						: "Source matches the saved specification.";
				return "Source changed. Review it before using /ocpt amend <replacement>.";
			}
			if (arg)
				return (
					specPage(t, Number(arg))
						.text?.split("\n")
						.map((row) => line(row, 1600))
						.join("\n") ?? ""
				);
			return [
				`${t.spec.kind} · ${t.spec.text.length} characters`,
				...t.spec.sections.map((title, i) => `${i}  ${line(title)}`),
				"/ocpt spec <index> · /ocpt spec check",
			].join("\n");
		}
		case "amend": {
			if (!s.task || terminal(s.task))
				throw new IntakeError(
					"Start or resume an objective before amending it.",
				);
			if (!s.task.waiting)
				throw new IntakeError(
					"Use /ocpt pause first. Amend replaces the scope, plan and evidence.",
				);
			const prior = s.task;
			const replacement = await intake(r, id, arg);
			await r.change(id, (t) => {
				if (
					t.id !== prior.id ||
					!t.waiting ||
					t.revision !== prior.revision + 1
				)
					throw new IntakeError(
						"Task changed during import; check /ocpt status.",
					);
				amend(t, replacement);
			});
			return "Scope replaced. Review /ocpt status, then /ocpt resume.";
		}
		case "cache": {
			const usage = s.metrics.usage;
			if (!usage?.cache)
				return "Cache usage unavailable: no host counters received in this session yet.";
			const total = usage.input + usage.cache.read + usage.cache.write;
			const count = (value: number) => value.toLocaleString("en-US");
			return [
				total
					? `${((usage.cache.read / total) * 100).toFixed(1)}% of session input read from cache`
					: "No input recorded yet",
				"",
				`Uncached input   ${count(usage.input)}`,
				`Cache read       ${count(usage.cache.read)}`,
				`Cache write      ${count(usage.cache.write)}`,
				`Output           ${count(usage.output)}`,
			].join("\n");
		}
		case "export": {
			const tasks = (await r.store.load()).tasks;
			const targetArg = args[0] && !args[0].startsWith("@") ? args[0] : "";
			const fileArg = args.find((a) => a.startsWith("@"))?.slice(1);
			const task = targetArg
				? tasks.find((t) => t.id === targetArg || t.id.startsWith(targetArg))
				: (s.task ?? tasks.findLast((t) => t.session === id));
			if (!task)
				return "No matching task found. Check /ocpt history for task IDs.";
			const report = formatTaskReport(task, r.settings);
			if (fileArg) {
				await writeWorkspaceExport(r, id, fileArg, report, [".md"]);
				return `Exported task report for ${task.id} to ${fileArg}.`;
			}
			return report;
		}
		case "history": {
			if (args[0] === "archive") {
				const keep = args[1] ? Number(args[1]) : 30;
				if (!Number.isInteger(keep) || keep < 0 || keep > 500) {
					throw new IntakeError(
						"Usage: /ocpt history archive [keepRecent 0..500]",
					);
				}
				const result = await r.store.archiveTerminal(keep);
				return result.archived
					? `Archived ${result.archived} completed/closed task(s) to tasks.archive.json. Active store now holds ${result.remaining} task(s).`
					: `Nothing to archive (${result.remaining} task(s) in active store, keeping ${keep} recent terminal tasks).`;
			}
			return (
				(await r.store.load()).tasks
					.toSorted((a, b) => b.updated - a.updated)
					.slice(0, 10)
					.map(
						(t) => `${labels[t.status]} · ${line(t.objective, 76)}\n  ${t.id}`,
					)
					.join("\n\n") || "No tasks yet. Use /ocpt start <objective>."
			);
		}
		case "status": {
			const tasks = (await r.store.load()).tasks;
			const t = current(tasks, id) ?? tasks.findLast((t) => t.session === id);
			return `${t ? describe(t, r.settings.maxCycles) : "No task yet. Use /ocpt start <objective>."}\n\n${active()}\n${r.idleSupported ? "Automatic continuation available" : "Manual continuation only"}`;
		}
		case "think": {
			const t =
				s.task ??
				(await r.store.load()).tasks.findLast((task) => task.session === id);
			if (arg) {
				const selected = thinkingMode.parse(arg);
				if (!s.task || terminal(s.task))
					return "Start a task first or set thinking.mode in plugin options.";
				await r.change(id, (task) => {
					if (!task.cognitive) {
						task.cognitive = createCognitiveState(
							{
								objective: task.objective,
								description: task.description,
								criteria: task.criteria,
								constraints: task.constraints,
								exclusions: task.exclusions,
								specSections: task.spec?.sections.length,
								failures: task.failures,
								stalls: task.stalls,
								strategyChanges: task.strategy.changes,
								priority: task.priority,
							},
							r.settings,
						);
					}
					task.cognitive.thinkingMode = selected;
					task.cognitive.lastUpdated = new Date().toISOString();
					savePoint(task, `Thinking mode: ${selected}`);
				});
				return `Thinking mode: ${selected}`;
			}
			if (!t) return "No task yet. Use /ocpt start <objective>.";
			const cog = t.cognitive;
			if (!cog) {
				return [
					`Thinking mode: ${r.settings.thinking.mode} (working memory not active for this task)`,
					`Mode: ${t.mode}`,
					"Use /ocpt think on|auto|off to change thinking mode.",
				].join("\n");
			}
			const hCounts = hypothesisSummary(cog);
			const deeper =
				cog.complexity.level === "complex" ||
				cog.complexity.level === "critical" ||
				hCounts.unresolved > 1 ||
				cog.openQuestions.length > 0;
			return [
				`Thinking: ${cog.thinkingMode} · Mode: ${t.mode}`,
				`Phase: ${cog.phase} · Complexity: ${cog.complexity.level}`,
				`Reason: ${line(cog.complexity.reason)}`,
				`Hypotheses: ${hCounts.total} (${hCounts.confirmed} confirmed, ${hCounts.unresolved} unresolved, ${hCounts.rejected} rejected)`,
				...cog.hypotheses.map(
					(h) =>
						`  ${h.id} [${h.status} · ${Math.round(h.confidence * 100)}%] ${line(h.claim, 120)}`,
				),
				...(cog.openQuestions.length
					? [
							"Uncertainties:",
							...cog.openQuestions.slice(-4).map((q) => `  ? ${line(q, 120)}`),
						]
					: []),
				`Next action: ${line(cog.nextAction, 140)}`,
				`Deeper investigation warranted: ${deeper ? "yes" : "no"}`,
			].join("\n");
		}
		case "memory": {
			const [sub = "", ...restArgs] = args;
			const restText = restArgs.join(" ").trim();
			if (!sub) {
				const st = await r.brain.stats();
				if (!st.total)
					return "Project Brain is empty. Verified decisions and findings will be saved as tasks complete.";
				const cats = Object.entries(st.byCategory)
					.map(([k, v]) => `${k}:${v}`)
					.join(" · ");
				const statuses = Object.entries(st.byStatus)
					.map(([k, v]) => `${k}:${v}`)
					.join(" · ");
				return [
					`Project Brain · ${st.total}/${st.limit} entries`,
					`Status: ${statuses}`,
					`Categories: ${cats}`,
					"",
					"Recent memories",
					...st.recent.map(
						(m) => `${m.id} [${m.category} · ${m.status}] ${line(m.title, 72)}`,
					),
					"",
					"/ocpt memory add <category> <title> :: <content> · search <query> · show <id>",
					"/ocpt memory verify <id> · resolve <keepId> <dropId> [reason] · forget <id>",
					"/ocpt memory prune [--apply] · export [md|json] [@file] · import @file.json",
				].join("\n");
			}
			if (sub === "export") {
				const fmtArg = restArgs.find((a) => a === "md" || a === "json") ?? "md";
				const fileArg = restArgs.find((a) => a.startsWith("@"))?.slice(1);
				const memories = await r.brain.list();
				const payload =
					fmtArg === "json"
						? formatBrainJson(memories)
						: formatBrainMarkdown(memories);
				if (fileArg) {
					await writeWorkspaceExport(
						r,
						id,
						fileArg,
						payload,
						fmtArg === "json" ? [".json"] : [".md"],
					);
					return `Exported ${memories.filter((m) => m.status !== "rejected").length} Project Brain memories (${fmtArg}) to ${fileArg}.`;
				}
				return payload;
			}
			if (sub === "import") {
				const fileArg = restArgs.find((a) => a.startsWith("@"))?.slice(1);
				if (!fileArg) return "Usage: /ocpt memory import @<path/to/brain.json>";
				const raw = await readWorkspaceImport(r, id, fileArg);
				const entries = parseBrainImport(raw);
				if (!entries.length)
					return "No valid non-sensitive memories found in import bundle.";
				let added = 0;
				let merged = 0;
				let disputed = 0;
				for (const entry of entries) {
					const saved = await r.brain.add(entry, {
						workspaceDir: r.host.location.directory,
					});
					if (saved.disputed) disputed++;
					else if (saved.merged) merged++;
					else added++;
				}
				s.memoryTaskKey = "";
				s.brief = undefined;
				return `Imported Project Brain from ${fileArg}: ${added} added, ${merged} updated/deduped${disputed ? `, ${disputed} marked disputed` : ""}.`;
			}
			if (sub === "add") {
				if (!restText)
					return "Usage: /ocpt memory add <category> <title> :: <content>  (or JSON object)";
				let entryInput: Parameters<typeof r.brain.add>[0];
				if (restText.startsWith("{")) {
					const raw = JSON.parse(restText) as Record<string, unknown>;
					const now = new Date().toISOString();
					entryInput = {
						category: memoryCategory.parse(raw.category ?? "convention"),
						title: String(raw.title ?? "").trim(),
						content: String(raw.content ?? "").trim(),
						tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
						files: Array.isArray(raw.files) ? raw.files.map(String) : [],
						symbols: Array.isArray(raw.symbols) ? raw.symbols.map(String) : [],
						status: "verified",
						confidence:
							typeof raw.confidence === "number" ? raw.confidence : 0.9,
						evidence: [
							{
								type: "user",
								reference: "Added explicitly via /ocpt memory add",
								provenance: "user",
								observedAt: now,
							},
						],
					};
				} else {
					const [catRaw = "", ...bodyParts] = restArgs;
					const cat = memoryCategory.parse(catRaw.toLowerCase());
					const body = bodyParts.join(" ").trim();
					const sepIdx = body.indexOf("::");
					const title = (sepIdx >= 0 ? body.slice(0, sepIdx) : body).trim();
					const content = (sepIdx >= 0 ? body.slice(sepIdx + 2) : body).trim();
					if (!title || !content)
						return "Usage: /ocpt memory add <category> <title> :: <content>";
					entryInput = {
						category: cat,
						title,
						content,
						status: "verified",
						confidence: 0.9,
						evidence: [
							{
								type: "user",
								reference: "Added explicitly via /ocpt memory add",
								provenance: "user",
								observedAt: new Date().toISOString(),
							},
						],
					};
				}
				const saved = await r.brain.add(entryInput, {
					workspaceDir: r.host.location.directory,
				});
				s.memoryTaskKey = "";
				s.brief = undefined;
				return saved.disputed
					? `Saved ${saved.memory.id} as disputed (contradicts existing memory). Review via /ocpt memory show ${saved.memory.id}.`
					: `${saved.merged ? "Updated" : "Saved"} memory ${saved.memory.id} [${saved.memory.category} · ${saved.memory.status}]: ${line(saved.memory.title, 72)}`;
			}
			if (sub === "verify") {
				const [targetId = "", ...noteParts] = restArgs;
				if (!targetId) return "Usage: /ocpt memory verify <id> [note]";
				const verified = await r.brain.verify(
					targetId,
					r.host.location.directory,
					noteParts.join(" ").trim() || undefined,
				);
				s.memoryTaskKey = "";
				s.brief = undefined;
				return `Verified memory ${verified.id} [${verified.category}]: ${line(verified.title, 72)}`;
			}
			if (sub === "resolve") {
				const [keepId = "", dropId = "", ...reasonParts] = restArgs;
				if (!keepId || !dropId)
					return "Usage: /ocpt memory resolve <keepId> <dropId> [reason]";
				const reason =
					reasonParts.join(" ").trim() ||
					"User resolved contradiction via /ocpt memory resolve";
				const resolved = await r.brain.resolveDispute(keepId, dropId, {
					type: "user",
					reference: reason,
					provenance: "user",
					observedAt: new Date().toISOString(),
				});
				s.memoryTaskKey = "";
				s.brief = undefined;
				return `Resolved dispute: kept ${resolved.winner.id} [${resolved.winner.status}], superseded ${resolved.superseded.id}.`;
			}
			if (sub === "search") {
				if (!restText) return "Usage: /ocpt memory search <query>";
				const hits = await r.brain.search(restText, {
					limit: 8,
					includeStale: true,
				});
				if (!hits.length)
					return `No memories matching "${line(restText, 60)}".`;
				return hits
					.map(
						(h) =>
							`${h.memory.id} [${h.memory.category} · ${h.memory.status}${h.memory.status === "stale" ? " !" : ""}] ${line(h.memory.title, 72)}\n  ${line(h.memory.content, 120)}`,
					)
					.join("\n\n");
			}
			if (sub === "show") {
				if (!restText) return "Usage: /ocpt memory show <id>";
				const m = await r.brain.get(restText);
				if (!m) return `Memory not found: ${restText}`;
				return [
					`${m.id} · ${m.category} · ${m.status} · confidence ${Math.round(m.confidence * 100)}%`,
					line(m.title),
					line(m.content),
					...(m.tags.length ? [`Tags: ${m.tags.join(", ")}`] : []),
					...(m.evidence.length
						? [
								"Evidence:",
								...m.evidence.map(
									(e) =>
										`  [${e.type}] ${line(e.reference, 120)} (${e.observedAt})`,
								),
							]
						: ["Evidence: none"]),
					`Updated: ${m.updatedAt} · Accesses: ${m.accessCount}`,
				].join("\n");
			}
			if (sub === "forget") {
				if (!restText) return "Usage: /ocpt memory forget <id>";
				const removed = await r.brain.forget(restText);
				s.memoryTaskKey = "";
				return removed
					? `Removed memory ${restText}.`
					: `Memory not found: ${restText}`;
			}
			if (sub === "prune") {
				await r.brain.checkStaleness(r.host.location.directory).catch(() => []);
				if (restText === "--apply" || restText === "apply") {
					const result = await r.brain.pruneApply();
					s.memoryTaskKey = "";
					s.brief = undefined;
					if (!result.removed.length) {
						return result.skippedDisputed
							? `Nothing removed. ${result.skippedDisputed} disputed entr${result.skippedDisputed === 1 ? "y requires" : "ies require"} /ocpt memory resolve.`
							: "No stale, rejected, duplicate, or low-value memories to remove.";
					}
					return [
						`Pruned ${result.removed.length} memor${result.removed.length === 1 ? "y" : "ies"}: ${result.removed.join(", ")}`,
						...(result.skippedDisputed
							? [
									`Skipped ${result.skippedDisputed} disputed entr${result.skippedDisputed === 1 ? "y" : "ies"} — resolve explicitly with /ocpt memory resolve.`,
								]
							: []),
					].join("\n");
				}
				const candidates = await r.brain.pruneCandidates();
				if (!candidates.length)
					return "No stale, rejected, duplicate, or low-value memories found.";
				return [
					`Cleanup candidates (${candidates.length}) — nothing deleted automatically:`,
					...candidates.map(
						(c) =>
							`${c.id} [${c.category} · ${c.status}] ${line(c.title, 64)} — ${c.reason}`,
					),
					"",
					"Use /ocpt memory forget <id>, /ocpt memory resolve <keep> <drop>, or /ocpt memory prune --apply.",
				].join("\n");
			}
			return "Usage: /ocpt memory [add | search | show | verify | resolve | forget | prune [--apply] | export [md|json] [@file] | import @file.json]";
		}
		case "resolve": {
			if (!s.task || terminal(s.task))
				return "Start or resume an active objective before resolving delegation conflicts.";
			const [idA = "", idB = "", ...resolutionParts] = args;
			const resolution = resolutionParts.join(" ").trim();
			if (!idA || !idB || !resolution) {
				const open = detectConflicts(s.task.delegations).filter(
					(c) => !c.resolved,
				);
				if (!open.length) return "No unresolved specialist conflicts.";
				return [
					"Unresolved specialist conflicts:",
					...open.map(
						(c) =>
							`${c.taskIds.join(" vs ")} [${c.severity}] ${c.roles.join(" / ")} — ${line(c.reason, 120)}`,
					),
					"",
					"Usage: /ocpt resolve <idA> <idB> <resolution>",
				].join("\n");
			}
			let resolvedCount = 0;
			const updated = await r.change(id, (task) => {
				resolvedCount = resolveDelegationConflict(
					task.delegations,
					[idA, idB],
					resolution,
				);
				recordEvent(task, "conflict_resolved", resolution.slice(0, 140));
			});
			s.brief = undefined;
			const remaining = detectConflicts(updated.delegations).filter(
				(c) => !c.resolved,
			).length;
			return resolvedCount
				? `Resolved specialist conflict (${idA}, ${idB}). Remaining unresolved: ${remaining}.`
				: `No matching delegation tasks found for ${idA}, ${idB}.`;
		}
		case "capabilities": {
			const memStats = await r.brain.stats().catch(() => null);
			const caps = s.capabilities;
			const integrations = caps
				? [
						`CodeGraph: ${caps.codegraph ? "available" : "unavailable"}`,
						`AFT: ${caps.aft.search || caps.aft.inspect || caps.aft.safety ? "available" : "unavailable"}`,
						`Magic Context: ${caps.magicContext.search || caps.magicContext.memory ? "available" : "unavailable"}`,
						`Native Delegation: ${caps.nativeDelegation ?? "unavailable (single-agent fallback)"}`,
					]
				: ["Context integrations: detected on next model turn"];
			return [
				`Auto routing ${router.auto ? "on" : "off"}`,
				"",
				...capability.options.map(
					(n) =>
						`${router.active.has(n) ? "●" : "○"}  ${n.padEnd(13)} ${router.active.has(n) ? "Active" : router.disabled.has(n) ? "Disabled" : "Ready"}`,
				),
				"",
				"/ocpt enable <name> · /ocpt disable <name>",
				"",
				`Cognitive engine: ${r.settings.thinking.mode} (default ${r.settings.thinking.defaultDepth}, maxHypotheses ${r.settings.thinking.maxHypotheses}, selfCritique ${r.settings.thinking.selfCritique ? "on" : "off"})`,
				`Project Brain: ${memStats ? `${memStats.total}/${memStats.limit} memories` : "unavailable"}`,
				...integrations,
				`Delegation: ${r.settings.delegation.enabled ? `${r.settings.delegation.mode} (max ${r.settings.delegation.maxConcurrentWorkers} concurrent, ${r.settings.delegation.maxWorkersPerObjective}/task)` : "disabled"}`,
				`Specialist roles: ${Object.keys(roleContracts).join(", ")}`,
				...(router.history.length
					? [
							"",
							"Recent activity",
							...router.history
								.slice(-4)
								.reverse()
								.map((h) => `${h.name} · ${h.reason}`),
						]
					: []),
			].join("\n");
		}
		case "auto":
			if (!arg) return active();
			router.auto = z.enum(["on", "off"]).parse(arg) === "on";
			if (!router.auto) router.expire();
			return active();
		case "enable":
		case "disable": {
			const name = nameOf(arg);
			if (op === "enable") await router.enable(name, "manual");
			else router.disable(name);
			if (s.task && !terminal(s.task))
				await r.change(id, (t) => {
					t.activations = router.history.slice(-32);
				});
			return active();
		}
	}
	if (op === "pause" || op === "stop") s.interrupt();
	if (op === "start" || op === "capture") {
		if (s.task && !terminal(s.task))
			return "One open task per session. Use /ocpt status or /ocpt resume.";
		const tpl = op === "start" ? parseTemplatePrefix(arg).template : undefined;
		const t = await intake(r, id, arg, op === "capture");
		if (tpl) {
			for (const specName of tpl.specialists) {
				await router.enable(specName, "intent").catch(() => {});
			}
		}
		await router.infer(t.objective).catch(() => {
			s.warning = "Specialist unavailable.";
		});
		t.activations = router.history.slice();
		let terminalCount = 0;
		await r.store.write((tasks) => {
			if (current(tasks, id))
				throw Error("One open task per session; stop current work");
			tasks.push(t);
			terminalCount = tasks.filter((x) => terminal(x)).length;
		});
		if (terminalCount > 60) {
			await r.store.archiveTerminal(40).catch(() => {});
		}
		s.set(t);
		s.suspended = false;
	} else if (op === "resume") {
		const tasks = (await r.store.load()).tasks;
		const candidate = arg
			? tasks.find((t) => t.id === arg)
			: current(tasks, id);
		if (
			candidate &&
			!terminal(candidate) &&
			(candidate.waiting || candidate.session !== id)
		) {
			const budget = budgetStop(candidate.usage, r.settings);
			if (budget)
				throw new IntakeError(
					`${budget}. Review /ocpt usage and adjust the configured limit.`,
				);
			if (candidate.spec?.changed)
				throw new IntakeError(
					"Use /ocpt amend to accept the changed specification.",
				);
			if (
				candidate.spec?.kind === "file" &&
				(await (candidate.session === id
					? inspectSource(r, id, candidate)
					: changedSource(r, id, candidate)))
			)
				throw new IntakeError(
					"Markdown source changed. Review and use /ocpt amend @path.md in the owning session.",
				);
		}
		if (candidate && candidate.session !== id && running(candidate)) {
			const original = await r.host.session
				.get({ sessionID: candidate.session })
				.catch(() => undefined);
			if (
				original?.time.busy &&
				(!original.time.idle || original.time.busy > original.time.idle)
			)
				throw Error("Pause the original session first");
		}
		const t = await r.store.write((tasks) => {
			const prev = current(tasks, id),
				target = arg ? tasks.find((t) => t.id === arg) : prev;
			// Check under the writer lock, before changing revision, budgets or ownership.
			if (target && target.session === id && running(target)) return;
			if (
				!target ||
				(prev && prev !== target) ||
				target.session !== candidate?.session ||
				target.revision !== candidate.revision
			)
				throw Error("Check /ocpt history and active task");
			if (
				target.session !== id &&
				running(target) &&
				r.sessions.get(target.session)?.task?.id === target.id
			)
				throw Error("Pause the original session first");
			if (target.recovery.scheduled)
				throw Error("Cancel scheduled wake with pause first");
			target.updated = Date.now();
			target.revision++;
			resume(target, id);
			return target;
		});
		if (!t) return "Task already running; no additional turn queued.";
		s.interrupt();
		for (const [other, state] of r.sessions)
			if (other !== id && state.task?.id === t.id) {
				state.interrupt();
				state.set();
			}
		s.set(t);
		s.suspended = false;
	} else if (op === "mode") {
		const selected = mode.parse(arg);
		if (s.task && !terminal(s.task))
			await r.change(id, (t) => {
				t.mode = selected;
				savePoint(t, "Mode changed");
			});
		else return "Start a task first or set the default in plugin options.";
		return `Mode: ${selected}`;
	} else if (op === "schedule") {
		if (
			s.task &&
			(budgetStop(s.task.usage, r.settings) || s.task.spec?.kind === "file")
		)
			throw new IntakeError(
				"Review the budget or use manual resume for a linked Markdown task.",
			);
		const at = Date.parse(arg);
		if (
			s.task?.mode !== "maximum" ||
			s.task.recovery.scheduled ||
			!running(s.task) ||
			!Number.isFinite(at) ||
			at <= Date.now() + 5000
		)
			throw Error("Need running maximum task and future ISO timestamp");
		const t = await r.change(id, (t) => {
			rest(t, "Scheduled rest", new Date(at).toISOString());
			t.recovery.wakeAt = at;
		});
		let automationID: string | undefined;
		try {
			const job = await r.host.experimental.automation.create({
				sessionID: id,
				name: `OCPT ${t.id}`,
				trigger: { type: "at", at: new Date(at).toISOString() },
				action: { type: "prompt", prompt: wakeText(t), to: { session: id } },
			});
			automationID = job.id;
			await r.change(id, (x) => {
				if (x.recovery.wakeAt !== at || x.status !== "WAITING")
					throw Error("Schedule superseded");
				x.recovery.scheduled = job.id;
			});
			return `Host wake requested: ${new Date(at).toISOString()}`;
		} catch {
			if (automationID)
				await r.host.experimental.automation
					.delete({ automationID })
					.catch(() => {});
			await r.change(id, (x) => {
				if (x.recovery.wakeAt === at) {
					x.recovery.wakeAt = null;
					rest(x, "Scheduling unavailable");
				}
			});
			return "Scheduling unavailable; /ocpt resume manually";
		}
	} else if (op === "pause" || op === "stop") {
		const job = s.task?.recovery.scheduled;
		await r.change(id, (x) => {
			x.recovery.scheduled = null;
			x.recovery.wakeAt = null;
			if (op === "stop") close(x);
			else rest(x, "Paused by user");
		});
		s.suspended = true;
		router.expire();
		if (job) await r.host.experimental.automation.delete({ automationID: job });
		return op === "stop"
			? "Task cancelled. See /ocpt history."
			: "Paused. Continue with /ocpt resume.";
	} else if (op === "attest") {
		if (
			s.task?.spec?.kind === "file" &&
			!terminal(s.task) &&
			!s.task.spec.changed &&
			(await inspectSource(r, id, s.task))
		)
			throw new IntakeError("Markdown source changed. Amend before attesting.");
		if (s.task?.spec?.changed)
			throw new IntakeError(
				"Amend the changed specification before attesting.",
			);
		const i = Number(args[0]);
		if (!Number.isInteger(i)) throw Error("Need criterion index");
		const updated = await r.change(id, (t) => {
			if (
				t.waiting &&
				!t.recovery.scheduled &&
				!t.recovery.pending.length &&
				!t.recovery.uncertain
			)
				resume(t, id);
			verify(t, i, args.slice(1).join(" "));
			if (!terminal(t)) rest(t, "Remaining criteria need evidence");
		});
		if (updated.status === "COMPLETED") {
			await consolidateExperience(updated, r.brain, {
				workspaceDir: r.host.location.directory,
			}).catch(() => {});
		}
		return describe(updated, r.settings.maxCycles);
	} else if (op === "verify") {
		if (s.task && budgetStop(s.task.usage, r.settings))
			throw new IntakeError(
				"Budget reached. Review /ocpt usage before requesting more work.",
			);
		await r.change(id, beginVerification);
	} else return help;
	const t = s.task;
	if (!t) throw Error("No task");
	try {
		await r.send(
			t,
			op === "verify"
				? "Check outstanding criteria now; report unverified items."
				: "Work on the active OCPT objective. Inspect any incomplete action before proceeding.",
		);
	} catch {
		await r.interrupt(id, "Host admission failed; inspect before resuming");
		return "Task saved. Admission failed; /ocpt resume.";
	}
	return `${op === "verify" ? "Verifying" : op === "resume" ? "Resumed" : "Started"} · ${line(t.objective, 88)}`;
}
