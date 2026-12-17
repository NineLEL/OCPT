import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "@opencode/plugin";
import type {
	SessionContext,
	SessionIdle,
} from "@opencode/plugin/promise/session";
import type { ToolHooks } from "@opencode/plugin/promise/tool";
import { z } from "zod";
import { ProjectBrain, type ProjectMemory } from "./brain.js";
import { Router } from "./capabilities/registry.js";
import { options, type Options } from "./config.js";
import { buildContextPacket, type CapabilitySummary } from "./context.js";
import {
	buildNativeDelegationPrompt,
	completeDelegation,
	createDelegation,
	detectConflicts,
	resolveDelegationConflict,
	retryDelegation,
} from "./delegation.js";
import { consolidateExperience, diagnose } from "./diagnostics.js";
import {
	capabilitySummary,
	guidance,
	instructions,
	marker,
	snapshot,
} from "./integrations.js";
import {
	after,
	before,
	checkCommand,
	extractMutatedPaths,
	highImpact,
	Metrics,
	risk,
} from "./observe.js";
import {
	digest,
	evaluate,
	recordEvent,
	resume,
	rest,
	running,
	terminal,
	update,
	type Task,
} from "./state.js";
import { Store, current } from "./store.js";
import { inspectSource, specPage } from "./intake.js";
import { budgetStop, cacheWarning, record, type UsageStep } from "./usage.js";

/**
 * Safe, sanitized error whose message never echoes untrusted input or secrets
 * and can be surfaced directly to the model to prevent blind retries.
 */
export class SafeDispatchError extends Error {}

// Only the outgoing message tail can vary. Never rewrite history, system or tools.
export function tail(e: SessionContext, text: string) {
	const last = e.messages.at(-1);
	if (
		last?.role === "user" &&
		last.content.some((p) => p.type === "text" && p.text.startsWith(marker))
	)
		return;
	e.messages = [
		...e.messages,
		{
			role: "user",
			content: [{ type: "text", text: `${marker} ${text}` }],
		},
	];
}

// Match only our own last handoff, not a user quotation or a redacted result.
// Keep a digest rather than another copy of the objective or transcript.
type Brief = { call: string; hash: string; length: number };
function visible(messages: SessionContext["messages"], brief: Brief) {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i];
		if (message?.role !== "tool") continue;
		for (const part of message.content) {
			if (
				part.type !== "tool-result" ||
				part.name !== "ocpt" ||
				part.id !== brief.call
			)
				continue;
			const result = part.result;
			if (result.type === "error") return false;
			const value =
				result.type === "content"
					? result.value.map((p) => (p.type === "text" ? p.text : "")).join("")
					: result.value;
			// Other hooks can label results. Verify the entire JSON payload, not the label.
			const text =
				typeof value === "string" ? value : (JSON.stringify(value) ?? "");
			const start = text.indexOf("{");
			return (
				start >= 0 &&
				digest(text.slice(start, start + brief.length)) === brief.hash
			);
		}
	}
	return false;
}

export class SessionState {
	router: Router;
	metrics = new Metrics();
	armed = false;
	generation = 0;
	known = false;
	task?: Task;
	model = "";
	toolSupport?: boolean;
	warning = "";
	guide = "";
	brief?: Brief;
	suspended = false;
	capabilities?: CapabilitySummary;
	private toolKey = "";
	relevantMemories: ProjectMemory[] = [];
	memoryTaskKey = "";
	contextFingerprint = "";
	constructor(
		settings: Options,
		private readonly notify: () => void,
	) {
		this.router = new Router(settings);
	}
	updateCapabilities(
		tools: SessionContext["tools"],
		indexed: boolean,
	): CapabilitySummary {
		const key = `${indexed ? "1" : "0"}:${Object.keys(tools).sort().join(",")}`;
		if (this.capabilities && this.toolKey === key) return this.capabilities;
		this.toolKey = key;
		this.capabilities = capabilitySummary(tools, indexed);
		return this.capabilities;
	}
	set(t?: Task) {
		if (
			!t ||
			!running(t) ||
			t.id !== this.task?.id ||
			t.mode !== this.task.mode ||
			t.recovery.count !== this.task.recovery.count
		)
			this.brief = undefined;
		this.task = t;
		this.known = true;
		this.metrics.change(t?.phase ?? "idle");
		if (!t || !running(t)) this.armed = false;
		this.notify();
	}
	interrupt() {
		this.brief = undefined;
		this.armed = false;
		this.generation++;
	}
	metering: Promise<void> = Promise.resolve();
}
export class Runtime {
	readonly sessions = new Map<string, SessionState>();
	readonly settings: Options;
	readonly store: Store;
	readonly brain: ProjectBrain;
	idleSupported = true;
	closed = false;
	changed: (id: string) => void = () => {};
	constructor(
		readonly host: Plugin.Context,
		store?: Store,
	) {
		this.settings = options.parse(host.options ?? {});
		this.store =
			store ?? new Store(host.location.directory, host.location.workspaceID);
		this.brain = new ProjectBrain(this.store.path);
	}
	session(id: string) {
		let s = this.sessions.get(id);
		if (!s) {
			s = new SessionState(this.settings, () => this.changed(id));
			this.sessions.set(id, s);
		}
		return s;
	}
	unavailable(id: string) {
		const s = this.session(id);
		s.interrupt();
		s.suspended = true;
		s.known = false;
	}
	async restore(id: string, s = this.session(id)) {
		if (s.known) return s;
		const t = current((await this.store.load()).tasks, id);
		if (s.known) return s;
		// A clean reload can reattach to the current turn without admitting another.
		// Leave interrupted actions to explicit resume and reconciliation.
		let restored = t;
		if (t && running(t)) {
			const reason = await this.reloadStop(id, t, s.suspended);
			if (s.known) return s;
			if (reason)
				restored = await this.store.change(
					id,
					(x) => {
						if (running(x)) rest(x, reason);
					},
					t.id,
				);
		}
		if (s.known) return s;
		s.set(restored);
		if (restored) {
			s.router.history.push(...restored.activations);
			s.suspended = !running(restored);
		}
		return s;
	}
	private async reloadStop(id: string, t: Task, unavailable: boolean) {
		if (
			unavailable ||
			t.recovery.pending.length ||
			t.recovery.uncertain ||
			t.delegations.some((d) => d.status === "running")
		)
			return "Runtime reloaded; inspect work and resume explicitly";
		const budget = budgetStop(t.usage, this.settings);
		if (budget) return budget;
		if (t.spec?.changed || t.spec?.kind === "file")
			return "Runtime reloaded; resume to recheck the linked specification";
		try {
			if ((await this.host.permission.list({ sessionID: id })).length)
				return "Permission pending; resolve before resuming";
			const { time } = await this.host.session.get({ sessionID: id });
			if (!time.busy || (time.idle && time.idle >= time.busy))
				return "Runtime reloaded while idle; resume explicitly";
		} catch {
			return "Runtime reloaded; host state unavailable, resume explicitly";
		}
	}
	async change(id: string, fn: (t: Task) => void) {
		const s = this.session(id);
		if (!s.task || terminal(s.task)) throw Error("No open task");
		const updated = await this.store.change(id, fn, s.task.id);
		if (s.task?.id === updated.id && updated.revision >= s.task.revision) {
			// Tracking intervening user work must not suspend the new prompt.
			if (!running(updated) && (running(s.task) || terminal(updated)))
				s.suspended = true;
			s.set(updated);
		}
		return updated;
	}
	async interrupt(id: string, reason: string) {
		const s = this.sessions.get(id);
		if (!s) return;
		s.interrupt();
		s.router.expire();
		if (s.task && running(s.task))
			await this.change(id, (t) => {
				if (running(t)) rest(t, reason);
			});
	}
	measure(id: string, seq: number, row: UsageStep) {
		const s = this.sessions.get(id);
		if (!s?.task || !running(s.task)) return;
		const owner = s.task.id;
		s.metering = s.metering
			.then(async () => {
				if (
					this.closed ||
					s.task?.id !== owner ||
					!running(s.task) ||
					seq <= (s.task.usage.sequence ?? -1)
				)
					return;
				let warning = false;
				const threshold = this.settings.cacheWarningPercent;
				await this.change(id, (t) => {
					if (!running(t)) return;
					const already = cacheWarning(t.usage, threshold);
					if (record(t.usage, seq, row))
						warning = !already && cacheWarning(t.usage, threshold);
				});
				if (warning)
					void this.notice(
						id,
						`Cache below ${threshold}% for 3 requests. See /ocpt usage.`,
					).catch(() => {});
			})
			.catch(() => {
				if (s.task?.id === owner && running(s.task)) this.unavailable(id);
			});
	}
	async prompt(id: string, text: string) {
		const s = await this.restore(id);
		if (s.task && running(s.task))
			await this.interrupt(
				id,
				"User intervened; review instructions before resuming",
			);
		s.suspended = false;
		s.warning = "";
		s.router.expire();
		await s.router.infer(text).catch(() => {
			s.warning = "Specialist unavailable; use core tools.";
		});
		this.changed(id);
	}
	async context(e: SessionContext) {
		const id = e.sessionID,
			s = await this.restore(id);
		const recent = e.messages.at(-1),
			scheduled = s.task;
		if (
			scheduled?.recovery.scheduled &&
			recent?.role === "user" &&
			recent.content.some(
				(p) => p.type === "text" && p.text.includes(wakeText(scheduled)),
			)
		) {
			await this.change(id, (t) => {
				if (
					t.recovery.scheduled &&
					t.recovery.wakeAt &&
					Date.now() >= t.recovery.wakeAt &&
					t.status === "WAITING"
				) {
					t.recovery.scheduled = null;
					t.recovery.wakeAt = null;
					const stop = budgetStop(t.usage, this.settings);
					if (stop || t.spec?.changed) {
						rest(
							t,
							stop ?? "Specification changed. Review scope.",
							undefined,
							true,
						);
						return;
					}
					resume(t, id);
				}
			});
		}
		const t = s.task && running(s.task) ? s.task : undefined;
		for (const name of this.settings.enabled)
			await s.router.enable(name, "preference").catch(() => {
				s.warning = "Configured specialist unavailable.";
			});
		if (t) {
			await s.router.infer(t.objective).catch(() => {
				s.warning = "Specialist unavailable.";
			});
			if (s.router.history.at(-1)?.at !== t.activations.at(-1)?.at)
				await this.change(id, (x) => {
					x.activations = s.router.history.slice(-32);
				});
		}
		if (!t && !s.router.active.size && !s.warning) {
			s.brief = undefined;
			s.guide = "";
			if (s.task?.waiting)
				tail(
					e,
					"Persistent work suspended. Answer only the new request. Do not resume without /ocpt resume.",
				);
			return;
		}
		const parts = [s.warning];
		const model = JSON.stringify(e.model);
		const indexed =
			!!(e.tools.codegraph_codegraph_explore || e.tools.codegraph_explore) &&
			existsSync(join(this.host.location.directory, ".codegraph"));
		s.updateCapabilities(e.tools, indexed);
		const guide = guidance(e.tools, indexed, s.router, t);
		if (t) {
			const doneCount = t.plan.filter((step) => step.done).length;
			const memKey = `${t.id}:${t.objective}:${t.phase}:${t.cognitive?.phase ?? ""}:${t.cognitive?.hypotheses.length ?? 0}:${t.cognitive?.openQuestions.length ?? 0}:${doneCount}:${t.discoveries.length}:${t.blockers.length}:${t.failures}`;
			if (s.memoryTaskKey !== memKey) {
				s.memoryTaskKey = memKey;
				const query =
					`${t.objective} ${t.description === t.objective ? "" : t.description}`.trim();
				const hits = await this.brain
					.search(query, {
						limit: 6,
						constraints: t.constraints,
						hypotheses: t.cognitive?.hypotheses.map((h) => h.claim),
						openQuestions: t.cognitive?.openQuestions,
						discoveries: t.discoveries,
						failures: t.blockers,
						sourceTaskId: t.id,
						includeStale: true,
						includeDisputed: true,
					})
					.catch(() => []);
				s.relevantMemories = hits.map((h) => h.memory);
			}
		} else {
			s.relevantMemories = [];
			s.memoryTaskKey = "";
		}
		if (s.model !== model || s.guide !== guide) s.brief = undefined;
		s.guide = guide;
		if (t) {
			const staleCount = t.evidence.filter(
				(ev) => ev.status === "stale",
			).length;
			const fp = digest(
				JSON.stringify({
					memories: s.relevantMemories.map((m) => `${m.id}:${m.status}`),
					conflicts: detectConflicts(t.delegations).filter((c) => !c.resolved)
						.length,
					stale: staleCount,
					loops: s.metrics.loops,
				}),
			).slice(0, 16);
			if (s.contextFingerprint && s.contextFingerprint !== fp) {
				s.brief = undefined;
			}
			s.contextFingerprint = fp;
		}
		const reuse = s.brief && visible(e.messages, s.brief);
		if (s.model !== model) {
			s.model = model;
			s.toolSupport = undefined;
		}
		if (t) {
			if (s.toolSupport === undefined) {
				s.toolSupport = true;
				try {
					const list = await this.host.model.list({ types: ["chat"] });
					s.toolSupport =
						list.data.find(
							(m) => m.providerID === e.model.providerID && m.id === e.model.id,
						)?.capabilities.tools ?? true;
				} catch {
					/* effective tools remain authoritative */
				}
			}
			if (s.toolSupport === false || !e.tools.ocpt) {
				await this.change(id, (x) =>
					rest(
						x,
						"Tool support unavailable; switch model or check tool permissions",
						undefined,
						true,
					),
				);
				tail(
					e,
					"Explain that task tools are unavailable and execution is blocked. Use /ocpt resume after switching.",
				);
				return;
			}
			if (!reuse) parts.push("Call ocpt action=status before acting.");
			if (t.strategy.reason)
				parts.push(
					"Try a shorter stage. Use status for ready alternatives; revise pending steps or report a concrete blocker.",
				);
			else if (t.failures || t.stalls)
				parts.push(
					"Use one shorter stage and a different approach; stop if still blocked.",
				);
			if (!this.idleSupported)
				parts.push(
					"Auto continuation unavailable. Before handing back unfinished work, record a wait with ocpt update, then request /ocpt resume.",
				);
			s.armed = true;
			s.suspended = false;
		}
		if (!t && s.task?.waiting)
			parts.push("Persistent work suspended. Answer only the new request.");
		if (!reuse && s.router.active.size)
			parts.push(
				`Active: ${[...s.router.active.keys()].join(", ")}. Use ocpt status for specialist guidance.`,
			);
		if (parts.some(Boolean)) tail(e, parts.filter(Boolean).join("\n"));
		if (s.router.active.size) this.changed(id);
	}
	async idle({ sessionID: id, background }: SessionIdle) {
		const s = this.sessions.get(id);
		if (!s || this.closed) return;
		if (background.some((job) => job.sessionID === id)) return;
		if (!s.task || !running(s.task)) {
			s.router.expire();
			this.changed(id);
			return;
		}
		if (!s.armed) return;
		s.armed = false;
		const generation = s.generation;
		try {
			await s.metering;
			const pending = await this.host.permission.list({ sessionID: id });
			if (generation !== s.generation || this.closed) return;
			const t = await this.change(id, (x) => {
				if (!running(x)) return;
				if (pending.length)
					rest(x, "Permission pending", "Resolve permission then /ocpt resume");
				else evaluate(x, this.settings);
			});
			if (!running(t)) {
				s.router.expire();
				this.changed(id);
				await this.notice(id, t.waiting?.reason ?? t.status);
				return;
			}
			if (generation !== s.generation || this.closed) return;
			await this.send(
				t,
				`Continue the next unverified milestone or report the concrete blocker. Cycle ${t.cycles}.`,
			);
		} catch {
			await this.interrupt(
				id,
				"Continuation unavailable; inspect last outcome",
			).catch(() => {});
		}
	}
	async send(t: Task, text: string) {
		if (budgetStop(t.usage, this.settings))
			throw Error("Objective budget reached");
		await this.host.session.synthetic({
			sessionID: t.session,
			id: `msg_ocpt${t.id.replaceAll("-", "")}_${t.revision}_${t.cycles}`,
			text,
			description: "OCPT work",
			delivery: "queue",
			resume: true,
		});
	}
	notice: (sessionID: string, text: string) => Promise<void> = async () => {};
	async before(e: ToolHooks["execute.before"]) {
		const s = this.sessions.get(e.sessionID),
			t = s?.task;
		if (s && ((t && running(t)) || s.router.active.has("AgentScope")))
			s.metrics.start(e.id);
		if (!s || !risk(e.tool, e.input)) return;
		if (e.tool === "plannotator" && t?.waiting && !terminal(t)) return;
		if (s.suspended) throw Error("OCPT suspended; wait for user direction");
		if (s.router.active.has("ReviewPilot"))
			throw Error("ReviewPilot is read-only; disable it before making changes");
		if (t && !terminal(t)) {
			const impact = running(t) && highImpact(e.tool, e.input, this.settings);
			await this.change(e.sessionID, (x) => {
				if (running(t) !== running(x) || s.suspended)
					throw Error("Task state changed before execution");
				if (impact) {
					rest(
						x,
						"High-impact action requires manual handling",
						undefined,
						true,
					);
					return;
				}
				before(
					x,
					e.id,
					checkCommand(e.tool, e.input, this.settings),
					extractMutatedPaths(e.tool, e.input),
					this.settings.verification.sharedConfigPatterns,
				);
			});
			if (impact) {
				throw Error(
					"OCPT suspended. Ask the user to handle the high-impact operation before resuming.",
				);
			}
		}
	}
	async after(e: ToolHooks["execute.after"]) {
		const s = this.sessions.get(e.sessionID);
		if (!s) return;
		const observing =
			(s.task && running(s.task)) || s.router.active.has("AgentScope");
		if (observing) s.metrics.observe(e);
		if (
			observing &&
			s.metrics.streak === 3 &&
			/^(read|grep|glob|aft_search|aft_zoom|aft_outline|ast_grep_search)$/.test(
				e.tool,
			)
		) {
			void this.notice(
				e.sessionID,
				"Three identical reads or searches. Reuse earlier results or narrow the query.",
			).catch(() => {});
		}
		if (!s.task || terminal(s.task) || e.tool === "ocpt") return;
		if (!running(s.task) && !s.task.recovery.pending.includes(digest(e.id)))
			return;
		if (e.status === "error" || risk(e.tool, e.input))
			await this.change(e.sessionID, (t) => after(t, e, this.settings));
	}
	async dispatch(id: string, value: unknown, call: string) {
		const s = await this.restore(id);
		const x = z
			.strictObject({
				action: z.enum(["status", "update", "analyze", "memory", "delegate"]),
				capability: z.string().optional(),
				data: z.string().max(160000).optional(),
			})
			.parse(value);
		if (x.action === "status") {
			const task = s.task;
			if (x.data !== undefined && x.data !== "{}") {
				if (!task || !running(task)) throw Error("No active task");
				const { section } = z
					.strictObject({ section: z.int().nonnegative() })
					.parse(JSON.parse(x.data));
				return specPage(task, section);
			}
			let result: Record<string, unknown>;
			if (task && running(task)) {
				const caps = s.capabilities ?? {
					codegraph: false,
					aft: {
						search: false,
						inspect: false,
						safety: false,
						background: false,
					},
					magicContext: {
						search: false,
						expand: false,
						memory: false,
						note: false,
					},
					plannotator: false,
					nativeDelegation: null,
				};
				const diags = diagnose(task, s.metrics, this.settings, {
					hasCodeGraph: caps.codegraph,
					hasInspect: caps.aft.inspect,
					memories: s.relevantMemories,
				});
				const packet = buildContextPacket(
					task,
					this.settings,
					s.relevantMemories,
					caps,
					diags,
				);
				result = {
					...snapshot(task),
					instructions: instructions(task),
					guidance: s.guide || undefined,
					contextPacket:
						packet.cognitive ||
						packet.projectMemory.length ||
						packet.delegation ||
						packet.diagnostics.length
							? packet
							: undefined,
				};
			} else {
				result = { status: task?.status ?? "No task", guidance: s.guide };
			}
			const text = JSON.stringify(result);
			s.brief = { call, hash: digest(text), length: text.length };
			return result;
		}
		const data = JSON.parse(x.data ?? "{}");
		if (x.action === "memory") {
			const req = z
				.strictObject({
					op: z.enum([
						"search",
						"add",
						"get",
						"stale",
						"forget",
						"resolve",
						"verify",
					]),
					query: z.string().max(400).optional(),
					id: z.string().max(64).optional(),
					winnerId: z.string().max(64).optional(),
					supersededId: z.string().max(64).optional(),
					reason: z.string().max(400).optional(),
					note: z.string().max(400).optional(),
					limit: z.int().min(1).max(20).optional(),
					entry: z.unknown().optional(),
				})
				.parse(data);
			if (req.op === "search") {
				const hits = await this.brain.search(req.query ?? "", {
					limit: req.limit ?? 6,
					includeStale: true,
				});
				return {
					results: hits.map((h) => ({
						...h.memory,
						score: Number(h.score.toFixed(2)),
						reasons: h.reasons,
					})),
				};
			}
			if (req.op === "get") {
				if (!req.id) throw new SafeDispatchError("Memory id is required.");
				const found = await this.brain.get(req.id);
				if (!found) throw new SafeDispatchError("Memory entry not found.");
				return found;
			}
			if (req.op === "add") {
				const saved = await this.brain.add(
					req.entry as Parameters<ProjectBrain["add"]>[0],
					{ workspaceDir: this.host.location.directory },
				);
				s.memoryTaskKey = "";
				return saved;
			}
			if (req.op === "stale") {
				const staleIds = await this.brain.checkStaleness(
					this.host.location.directory,
				);
				s.memoryTaskKey = "";
				return { staleIds };
			}
			if (req.op === "resolve") {
				if (!req.winnerId || !req.supersededId) {
					throw new SafeDispatchError(
						"winnerId and supersededId are required to resolve a memory dispute.",
					);
				}
				const resolved = await this.brain.resolveDispute(
					req.winnerId,
					req.supersededId,
					{
						type: "tool",
						reference: req.reason?.trim() || "Resolved via ocpt memory tool",
						provenance: "tool",
						observedAt: new Date().toISOString(),
					},
				);
				s.memoryTaskKey = "";
				s.brief = undefined;
				return resolved;
			}
			if (req.op === "verify") {
				if (!req.id) throw new SafeDispatchError("Memory id is required.");
				const verified = await this.brain.verify(
					req.id,
					this.host.location.directory,
					req.note,
				);
				s.memoryTaskKey = "";
				s.brief = undefined;
				return verified;
			}
			if (!req.id) throw new SafeDispatchError("Memory id is required.");
			const removed = await this.brain.forget(req.id);
			s.memoryTaskKey = "";
			return { removed };
		}
		if (x.action === "delegate") {
			if (!s.task || !running(s.task))
				throw new SafeDispatchError("No active running task for delegation.");
			const req = z
				.strictObject({
					op: z.enum([
						"plan",
						"complete",
						"fail",
						"retry",
						"conflicts",
						"resolve",
					]),
					assignment: z.unknown().optional(),
					result: z.unknown().optional(),
					taskId: z.string().max(64).optional(),
					taskIds: z.array(z.string().max(64)).max(6).optional(),
					resolution: z.string().max(600).optional(),
				})
				.parse(data);
			if (req.op === "conflicts") {
				return { conflicts: detectConflicts(s.task.delegations) };
			}
			if (req.op === "resolve") {
				if (!req.taskIds?.length || !req.resolution)
					throw Error("taskIds and resolution required");
				let resolved = 0;
				await this.change(id, (task) => {
					resolved = resolveDelegationConflict(
						task.delegations,
						req.taskIds as string[],
						req.resolution as string,
					);
					recordEvent(
						task,
						"conflict_resolved",
						(req.resolution as string).slice(0, 140),
					);
				});
				return { resolved, conflicts: detectConflicts(s.task.delegations) };
			}
			if (req.op === "plan") {
				let created: ReturnType<typeof createDelegation> | undefined;
				await this.change(id, (task) => {
					created = createDelegation(
						task.delegations,
						req.assignment as Parameters<typeof createDelegation>[1],
						this.settings.delegation,
					);
					task.delegations.push(created);
					recordEvent(
						task,
						"delegation_started",
						`${created.task.role}: ${created.task.objective.slice(0, 110)}`,
					);
				});
				if (!created) throw Error("Failed to create delegation");
				return {
					delegation: created,
					prompt: buildNativeDelegationPrompt(
						created.task,
						s.capabilities?.nativeDelegation ?? undefined,
					),
					nativeTool: s.capabilities?.nativeDelegation ?? null,
				};
			}
			if (req.op === "complete" || req.op === "fail") {
				let updated: ReturnType<typeof completeDelegation> | undefined;
				await this.change(id, (task) => {
					updated = completeDelegation(
						task.delegations,
						req.result,
						this.settings.delegation,
						req.op === "fail",
					);
					recordEvent(
						task,
						req.op === "fail" ? "delegation_failed" : "delegation_completed",
						`${updated.task.role}: ${updated.result?.summary.slice(0, 110) ?? updated.status}`,
					);
				});
				return {
					delegation: updated,
					conflicts: detectConflicts(s.task.delegations),
				};
			}
			if (!req.taskId) throw Error("Delegation taskId required");
			let retried: ReturnType<typeof retryDelegation> | undefined;
			await this.change(id, (task) => {
				retried = retryDelegation(
					task.delegations,
					req.taskId as string,
					this.settings.delegation,
				);
			});
			return { delegation: retried };
		}
		if (x.action === "update") {
			await s.metering;
			if (
				s.task?.spec?.kind === "file" &&
				running(s.task) &&
				data?.criterion !== undefined &&
				(await inspectSource(this, id, s.task))
			)
				throw new SafeDispatchError(
					"Source file changed; review and /ocpt amend before verifying.",
				);
			const t = await this.change(id, (task) =>
				update(task, data, this.settings.thinking.maxHypotheses),
			);
			if (t.status === "COMPLETED") {
				await consolidateExperience(t, this.brain, {
					workspaceDir: this.host.location.directory,
				}).catch(() => {});
			}
			return {
				status: t.status,
				done: t.plan.flatMap((step, i) => (step.done ? [i] : [])),
				verified: t.evidence
					.filter((e) => (e.status ?? "verified") === "verified")
					.map((e) => e.criterion),
				proofs: snapshot(t).proofs,
			};
		}
		const mod = [...s.router.active].find(
			([name]) => name === x.capability,
		)?.[1];
		if (!mod)
			throw new SafeDispatchError(
				"Enable the requested specialist first before calling analyze.",
			);
		return mod.analyze(data, s.metrics, s.task);
	}
}
export function wakeText(t: Task) {
	return `OCPT scheduled check ${t.id} at ${t.recovery.wakeAt}. Continue only if the runtime confirms an active task. Otherwise stop.`;
}
