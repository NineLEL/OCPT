import { z } from "zod";
import { nameOf } from "./capabilities/registry.js";
import { createCognitiveState, hypothesisSummary } from "./cognitive.js";
import { capability, mode, thinkingMode } from "./config.js";
import { roleContracts } from "./delegation.js";
import { type Runtime, wakeText } from "./runtime.js";
import {
	beginVerification,
	close,
	rest,
	resume,
	running,
	savePoint,
	terminal,
	verify,
} from "./state.js";
import { current } from "./store.js";
import {
	intake,
	IntakeError,
	specPage,
	amend,
	inspectSource,
	changedSource,
} from "./intake.js";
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
		case "history":
			return (
				(await r.store.load()).tasks
					.toSorted((a, b) => b.updated - a.updated)
					.slice(0, 10)
					.map(
						(t) => `${labels[t.status]} · ${line(t.objective, 76)}\n  ${t.id}`,
					)
					.join("\n\n") || "No tasks yet. Use /ocpt start <objective>."
			);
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
					"/ocpt memory search <query> · show <id> · forget <id> · prune",
				].join("\n");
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
					"Use /ocpt memory forget <id> to remove an entry.",
				].join("\n");
			}
			return "Usage: /ocpt memory [search <query> | show <id> | forget <id> | prune]";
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
		const t = await intake(r, id, arg, op === "capture");
		await router.infer(t.objective).catch(() => {
			s.warning = "Specialist unavailable.";
		});
		t.activations = router.history.slice();
		await r.store.write((tasks) => {
			if (current(tasks, id))
				throw Error("One open task per session; stop current work");
			tasks.push(t);
		});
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
		return describe(
			await r.change(id, (t) => {
				if (
					t.waiting &&
					!t.recovery.scheduled &&
					!t.recovery.pending.length &&
					!t.recovery.uncertain
				)
					resume(t, id);
				verify(t, i, args.slice(1).join(" "));
				if (!terminal(t)) rest(t, "Remaining criteria need evidence");
			}),
			r.settings.maxCycles,
		);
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
