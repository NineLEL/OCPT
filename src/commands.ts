import { z } from "zod";
import { nameOf } from "./capabilities/registry.js";
import { capability, mode } from "./config.js";
import { type Runtime, wakeText } from "./runtime.js";
import {
	beginVerification,
	close,
	create,
	rest,
	resume,
	running,
	savePoint,
	terminal,
	verify,
	type Task,
} from "./state.js";
import { current } from "./store.js";

const help = `/ocpt start <objective or JSON> · status · cache · history · pause · resume [task-id] · stop · verify · attest <index> <evidence> · mode deep|balanced|maximum · schedule <ISO time> · capabilities · enable|disable <name> · auto on|off`;
function describe(t: Task) {
	return [
		`${t.status} / ${t.phase} · ${t.mode} · ${t.cycles} continuations`,
		`${t.objective} (${t.id})`,
		`Steps: ${t.plan.filter((s) => s.done).length}/${t.plan.length} · Verified: ${t.evidence.length}/${t.criteria.length}`,
		...t.criteria.map(
			(c, i) =>
				`${i}. ${t.evidence.some((e) => e.criterion === i) ? "✓" : "○"} ${c}`,
		),
		t.waiting && `${t.waiting.reason} → ${t.waiting.condition}`,
		t.recovery.uncertain && "Inspect previous action before retry.",
		`Checkpoint: ${t.checkpoints.at(-1)?.reason ?? "none"}`,
	]
		.filter(Boolean)
		.join("\n");
}
export async function command(r: Runtime, id: string, line: string) {
	const [op = "", ...args] = line.trim().split(/\s+/),
		arg = line.trim().slice(op.length).trim();
	const s = await r.restore(id),
		router = s.router;
	const active = () =>
		`Active: ${[...router.active.keys()].join(", ") || "none"} · auto ${router.auto ? "on" : "off"}`;
	switch (op) {
		case "":
		case "help":
			return help;
		case "cache": {
			const usage = s.metrics.usage;
			if (!usage?.cache)
				return "Cache usage unavailable: no host counters received in this session yet.";
			return `Latest host session counters: input ${usage.input}, cache read ${usage.cache.read}, cache write ${usage.cache.write}, output ${usage.output}.`;
		}
		case "history":
			return (
				(await r.store.load()).tasks
					.toSorted((a, b) => b.updated - a.updated)
					.slice(0, 10)
					.map((t) => `${t.id} ${t.status} ${t.objective}`)
					.join("\n") || "No tasks"
			);
		case "status": {
			const tasks = (await r.store.load()).tasks;
			const t = current(tasks, id) ?? tasks.findLast((t) => t.session === id);
			return `${t ? describe(t) : "No task"}\n${active()}\n${r.idleSupported ? "Idle hook available" : "Manual continuation only"}`;
		}
		case "capabilities":
			return `${capability.options.join(", ")}\n${active()}\nDisabled: ${[...router.disabled].join(", ") || "none"}\n${router.history
				.slice(-6)
				.map((h) => `${h.name}: ${h.reason}`)
				.join("\n")}`;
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
	if (op === "start") {
		if (s.task && !terminal(s.task))
			return "One open task per session. Use /ocpt status or /ocpt resume.";
		const t = create(
			id,
			arg.startsWith("{") ? JSON.parse(arg) : { objective: arg },
			r.settings,
		);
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
		const t = await r.change(id, (x) => {
			x.recovery.scheduled = null;
			x.recovery.wakeAt = null;
			if (op === "stop") close(x);
			else rest(x, "Paused by user");
		});
		s.suspended = true;
		router.expire();
		if (job) await r.host.experimental.automation.delete({ automationID: job });
		return describe(t);
	} else if (op === "attest") {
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
		);
	} else if (op === "verify") await r.change(id, beginVerification);
	else return help;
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
	return `${t.status}: ${t.objective}`;
}
