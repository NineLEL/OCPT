import { capability, type Name, type Options } from "../config.js";
import type { Task } from "../state.js";
import type { Metrics } from "../observe.js";
export type Analyst = {
	guide: string;
	analyze: (data: unknown, metrics: Metrics, task?: Task) => unknown;
};
type Entry = { intent: RegExp; uses: string[]; load: () => Promise<Analyst> };
export const manifest: Record<Name, Entry> = {
	ArchGuard: {
		intent:
			/^(?:analy[sz]e|inspect|map|check|evaluate|review) (?:the |our |this )?(?:project |codebase )?(?:architecture|module boundaries|circular dependencies|coupling|refactor)\b/i,
		uses: ["graph", "inspect"],
		load: () => import("./arch.js"),
	},
	ReviewPilot: {
		intent:
			/^review (?:the |my |our |this |these )?(?:(?:staged|unstaged|uncommitted|recent|changed|current) )?(?:changes|diff|files|commit|branch|patch|pr|pull request|code)\b/i,
		uses: ["shell", "inspect"],
		load: () => import("./review.js"),
	},
	TestMind: {
		intent:
			/^(?:improve|increase|check|find|prioriti[sz]e|select|run|diagnose|add|write|fix) (?:the |our )?(?:test coverage|coverage|(?:(?:relevant|affected|flaky|targeted|regression|failing|unit) )?tests?)\b/i,
		uses: ["search", "shell"],
		load: () => import("./tests.js"),
	},
	DevFlow: {
		intent:
			/^(?:coordinate|manage|inspect|check|organize|plan|resolve) (?:my |the |multiple |parallel )?(?:git status|branches|worktrees|merge conflicts|commits|parallel agents)\b/i,
		uses: ["shell", "parallel"],
		load: () => import("./git.js"),
	},
	SupplyGuard: {
		intent:
			/^(?:audit|inspect|review|check) (?:the |our |project )?(?:dependencies|packages|lockfile|package licenses|outdated packages)\b/i,
		uses: ["read", "shell"],
		load: () => import("./supply.js"),
	},
	AgentScope: {
		intent:
			/^(?:investigate|analy[sz]e|measure|report|diagnose|inspect) (?:the |my )?(?:inefficient agent|agent (?:behavior|efficiency|loops|costs)|tool usage|repeated exploration)\b/i,
		uses: [],
		load: () => import("./scope.js"),
	},
};
export function route(text: string) {
	const request = text
		.trim()
		.replace(/\s+/g, " ")
		.replace(/^(?:please |(?:can|could|would) you (?:please )?)/i, "");
	const match = (value: string) =>
		capability.options.find((n) => manifest[n].intent.test(value));
	const direct = match(request);
	if (direct) return direct;
	// Remove just the project phrase between the directive and its object.
	// Require a possessive or a proper name, never arbitrary intervening prose.
	const named = request.match(/^(\w+) (?:(?:the|our|my|this) )?(.+)$/);
	if (!named?.[2]) return;
	const [, verb, object] = named;
	const words = object.split(" ", 4);
	for (let i = 1; i < words.length; i++) {
		const name = words.slice(0, i).join(" ");
		if (
			!/^(?:[\w.-]+ ){0,2}[\w.-]+['’]s$/.test(name) &&
			!words.slice(0, i).every((word) => /^[A-Z][\w.-]*$/.test(word))
		)
			continue;
		const result = match(`${verb} ${object.slice(name.length + 1)}`);
		if (result) return result;
	}
}
export function nameOf(s: string) {
	const name = capability.options.find(
		(n) => n.toLowerCase() === s.toLowerCase(),
	);
	if (!name) throw Error("Unknown capability");
	return name;
}
export class Router {
	readonly active = new Map<Name, Analyst>();
	readonly disabled: Set<Name>;
	readonly permanent = new Set<Name>();
	readonly history: Task["activations"] = [];
	private loading = new Map<Name, Promise<Analyst>>();
	auto: boolean;
	constructor(settings: Options) {
		this.auto = settings.auto;
		this.disabled = new Set(settings.disabled);
	}
	record(name: Name, reason: Task["activations"][number]["reason"]) {
		this.history.push({ name, reason, at: Date.now() });
		if (this.history.length > 32) this.history.shift();
	}
	async enable(name: Name, reason: "manual" | "intent" | "preference") {
		if (reason === "manual") this.disabled.delete(name);
		if (this.disabled.has(name)) return;
		if (reason !== "intent") this.permanent.add(name);
		if (this.active.has(name)) return;
		const load = this.loading.get(name) ?? manifest[name].load();
		this.loading.set(name, load);
		try {
			const module = await load;
			if (!this.disabled.has(name) && !this.active.has(name)) {
				this.active.set(name, module);
				this.record(name, reason);
			}
		} catch {
			this.permanent.delete(name);
			throw Error("Specialist unavailable; use core tools");
		} finally {
			this.loading.delete(name);
		}
	}
	disable(name: Name) {
		this.disabled.add(name);
		this.permanent.delete(name);
		if (this.active.delete(name)) this.record(name, "disabled");
	}
	expire() {
		for (const name of this.active.keys())
			if (!this.permanent.has(name)) {
				this.active.delete(name);
				this.record(name, "expired");
			}
	}
	async infer(text: string) {
		const match = this.auto && route(text);
		if (match) await this.enable(match, "intent");
	}
}
