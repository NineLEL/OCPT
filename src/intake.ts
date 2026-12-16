import { open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";
import type { Runtime } from "./runtime.js";
import {
	create,
	digest,
	fact,
	specText,
	update,
	type Task,
	rest,
	invalidate,
	terminal,
} from "./state.js";
import {
	parseTemplatePrefix,
	TEMPLATE_NAMES,
	type TaskTemplate,
} from "./templates.js";

export class IntakeError extends Error {}
type Spec = NonNullable<Task["spec"]>;
const size = 1600;
const limit = 32000;

function checked(text: string) {
	if (text.length > limit)
		throw new IntakeError(
			`Received ${text.length} characters. Split the specification into objectives of at most ${limit} characters.`,
		);
	const parsed = specText.safeParse(text);
	if (!parsed.success)
		throw new IntakeError(
			"Use nonempty plain text without credentials, binary data or long opaque strings.",
		);
	return parsed.data;
}

// Persist the exact accepted text once; offsets are reconstructed deterministically.
export function sections(text: string) {
	const pages: string[] = [];
	while (text.length) {
		let end = Math.min(text.length, size);
		if (text.length > size) {
			const line = text.lastIndexOf("\n", size - 1) + 1;
			if (line >= 1024) end = line;
			else if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--;
		}
		pages.push(text.slice(0, end));
		text = text.slice(end);
	}
	return pages;
}

function extract(text: string) {
	const lists = {
		criteria: [] as string[],
		constraints: [] as string[],
		exclusions: [] as string[],
		steps: [] as string[],
	};
	let group: keyof typeof lists | undefined;
	let fence = "";
	for (const row of text.split(/\r?\n/)) {
		const value = row.trim();
		const delimiter = value.match(/^(```|~~~)/)?.[0];
		if (delimiter) {
			if (!fence) fence = delimiter;
			else if (fence === delimiter) fence = "";
			continue;
		}
		if (fence) continue;
		const heading = value
			.replace(/^#+\s*/, "")
			.replace(/:$/, "")
			.toLowerCase();
		if (
			/^(acceptance criteria|completion criteria|criteria|definition of done)$/.test(
				heading,
			)
		)
			group = "criteria";
		else if (/^(constraints|rules)$/.test(heading)) group = "constraints";
		else if (/^(exclusions|out of scope|non-goals)$/.test(heading))
			group = "exclusions";
		else if (/^(steps|milestones|implementation plan)$/.test(heading))
			group = "steps";
		else if (/^#/.test(value) || value.endsWith(":")) group = undefined;
		else if (group) {
			const bullet = value.match(
				/^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/,
			)?.[1];
			if (bullet) lists[group].push(fact.parse(bullet));
		}
	}
	return lists;
}

async function fileText(r: Runtime, id: string, path: string) {
	if (
		isAbsolute(path) ||
		path.includes(":") ||
		!path.toLowerCase().endsWith(".md") ||
		path.split(/[\\/]/).includes("..")
	)
		throw new IntakeError(
			"Use a workspace-relative Markdown file, for example @docs/SPEC.md.",
		);
	const root = await realpath(r.host.location.directory);
	const target = await realpath(resolve(root, path));
	const rel = relative(root, target);
	if (
		isAbsolute(rel) ||
		rel === ".." ||
		rel.startsWith(`..${sep}`) ||
		!target.toLowerCase().endsWith(".md")
	)
		throw new IntakeError("Specification must be inside this workspace.");
	await r.host.permission.assert({
		sessionID: id,
		action: "read",
		resources: [target],
	});
	if ((await realpath(target)) !== target)
		throw new IntakeError(
			"The source path changed during approval. Retry the import.",
		);
	const file = await open(target, "r");
	try {
		const stat = await file.stat();
		if (!stat.isFile() || stat.size > limit * 4)
			throw new IntakeError(
				"Choose a plain Markdown file up to 32,000 characters.",
			);
		return new TextDecoder("utf-8", { fatal: true }).decode(
			await file.readFile(),
		);
	} finally {
		await file.close();
	}
}

async function issueText(r: Runtime, id: string, ref: string) {
	if (
		!/^[\w-]+\/[\w.-]+\/[1-9]\d*$/.test(ref) ||
		ref.split("/").some((s) => s === ".." || s === ".")
	)
		throw new IntakeError(
			"Use @issue://owner/repo/42 or configure githubRepository for @issue://42.",
		);
	const [owner, repo, number] = ref.split("/");
	const url = `https://api.github.com/repos/${owner}/${repo}/issues/${number}`;
	await r.host.permission.assert({
		sessionID: id,
		action: "webfetch",
		resources: [url],
	});
	const response = await fetch(url, {
		redirect: "error",
		signal: AbortSignal.timeout(15000),
		credentials: "omit",
	});
	if (!response.ok)
		throw new IntakeError(
			`GitHub returned ${response.status}. Use a public issue or import local Markdown.`,
		);
	const issue = z
		.object({ title: fact, body: z.string().nullable() })
		.parse(await response.json());
	return `# ${issue.title}\n\n${issue.body ?? ""}`;
}

function applyTemplate(t: Task, template: TaskTemplate) {
	for (const c of template.constraints) {
		if (!t.constraints.includes(c)) t.constraints.push(c);
	}
	if (
		t.criteria.length === 1 &&
		(t.criteria[0] === t.objective ||
			t.criteria[0] === "Satisfy the complete saved specification")
	) {
		t.criteria = template.criteria(t.objective);
	}
	if (!t.plan.length) {
		update(t, { plan: template.milestones(t.objective) });
	}
}

export async function intake(
	r: Runtime,
	id: string,
	rawArg: string,
	capture = false,
) {
	let arg = rawArg;
	let template: TaskTemplate | undefined;
	if (!capture) {
		const parsedTpl = parseTemplatePrefix(rawArg);
		if (parsedTpl.invalidName) {
			throw new IntakeError(
				`Unknown template "${parsedTpl.invalidName}". Use one of: ${TEMPLATE_NAMES.join(", ")}.`,
			);
		}
		if (parsedTpl.template) {
			if (!parsedTpl.remainder) {
				throw new IntakeError(
					`Provide an objective after --template ${parsedTpl.template.name}.`,
				);
			}
			template = parsedTpl.template;
			arg = parsedTpl.remainder;
		}
	}
	let kind: Spec["kind"] = "inline",
		source: string | undefined,
		raw = arg;
	if (capture) {
		if (arg) throw new IntakeError("Use /ocpt capture without arguments.");
		const messages = await r.host.session.context({ sessionID: id });
		const last = messages.findLast(
			(m) => m.type === "user" && !/^\s*\/ocpt\b/i.test(m.text),
		);
		if (last?.type !== "user" || !last.text.trim())
			throw new IntakeError(
				"No recent user text is available. Use /ocpt start instead.",
			);
		raw = last.text;
		kind = "capture";
	} else if (arg.startsWith("@issue://")) {
		kind = "issue";
		source = arg.slice("@issue://".length);
		if (/^\d+$/.test(source))
			source = `${r.settings.githubRepository ?? ""}/${source}`;
		raw = await issueText(r, id, source);
	} else if (arg.startsWith("@")) {
		kind = "file";
		source = fact.parse(arg.slice(1));
		raw = await fileText(r, id, source);
	} else if (arg.startsWith("{")) {
		const value = JSON.parse(arg);
		if (typeof value?.objective !== "string" || value.objective.length <= 600) {
			const created = create(id, value, r.settings);
			if (template) applyTemplate(created, template);
			return created;
		}
		raw = value.objective;
	}
	const text = checked(raw);
	const parsed = extract(text);
	if (
		kind === "inline" &&
		text.length <= 600 &&
		!Object.values(parsed).some((items) => items.length)
	) {
		const created = create(id, { objective: text }, r.settings);
		if (template) applyTemplate(created, template);
		return created;
	}
	const pages = sections(text);
	const title =
		text
			.replace(/^#+\s*/, "")
			.split("\n")[0]
			?.trim()
			.slice(0, 200) || "Review specification";
	const data = kind === "inline" && arg.startsWith("{") ? JSON.parse(arg) : {};
	const t = create(
		id,
		{
			constraints: parsed.constraints,
			exclusions: parsed.exclusions,
			criteria: parsed.criteria.length
				? parsed.criteria
				: ["Satisfy the complete saved specification"],
			...data,
			objective: title,
		},
		r.settings,
	);
	t.spec = {
		kind,
		source,
		hash: digest(text),
		text,
		changed: false,
		sections: pages.map(
			(p, i) =>
				p
					.match(/^#{1,6}\s+(.+)$/m)?.[1]
					?.trim()
					.slice(0, 60) || `Part ${i + 1}`,
		),
	};
	const labels = parsed.steps.length
		? parsed.steps
		: t.criteria.length >= 2
			? t.criteria
			: [];
	if (labels.length) {
		if (labels.length > 24)
			throw new IntakeError(
				"Split the specification into at most 24 milestones per task.",
			);
		const plan = labels.map((label, i) => ({
			label: label.slice(0, 80),
			depends: i && parsed.steps.length ? [i - 1] : [],
			risk: "medium",
		}));
		update(t, { plan });
	} else if (text.length > 600) {
		update(t, {
			plan: [
				{
					label: "Identify constraints, risks and missing acceptance criteria",
					depends: [],
					risk: "low",
				},
				{
					label: `Carry out: ${title.slice(0, 100)}`,
					depends: [0],
					risk: "medium",
				},
				{
					label: "Check the result against the complete specification",
					depends: [1],
					risk: "low",
				},
			],
		});
	}
	if (template) applyTemplate(t, template);
	return t;
}

export function specPage(t: Task, index: number) {
	if (
		!t.spec ||
		!Number.isInteger(index) ||
		index < 0 ||
		index >= t.spec.sections.length
	)
		throw new IntakeError("Choose a section index from /ocpt spec.");
	return {
		section: index,
		count: t.spec.sections.length,
		text: sections(t.spec.text)[index],
	};
}

export async function changedSource(r: Runtime, id: string, t: Task) {
	const spec = t.spec;
	if (!spec?.source)
		throw new IntakeError("This objective has no linked source to check.");
	const raw =
		spec.kind === "file"
			? await fileText(r, id, spec.source)
			: await issueText(r, id, spec.source);
	return digest(raw.trim()) !== spec.hash;
}

export async function inspectSource(r: Runtime, id: string, t: Task) {
	const changed = await changedSource(r, id, t);
	if (changed && !terminal(t))
		await r.change(id, (x) => {
			if (x.id !== t.id || !x.spec || x.spec.hash !== t.spec?.hash)
				throw new IntakeError("Scope changed. Check again.");
			x.spec.changed = true;
			invalidate(x);
			rest(
				x,
				"Specification changed. Review and amend before continuing.",
				"/ocpt amend <replacement>",
				true,
			);
		});
	return changed;
}

export function amend(t: Task, replacement: Task) {
	if (
		terminal(t) ||
		t.recovery.pending.length ||
		t.recovery.uncertain ||
		t.recovery.scheduled
	)
		throw new IntakeError(
			"Pause scheduled work and reconcile unfinished actions before amending.",
		);
	const {
		objective,
		spec,
		description,
		criteria,
		constraints,
		exclusions,
		priority,
		plan,
	} = replacement;
	Object.assign(t, {
		objective,
		spec,
		description,
		criteria,
		constraints,
		exclusions,
		priority,
		plan,
	});
	invalidate(t);
	t.strategy = {
		changes: t.strategy.changes + 1,
		reason: "Review the new scope and rebuild the remaining plan.",
	};
	t.decisions = [];
	t.discoveries = [];
	rest(t, "Objective amended; review scope before resuming");
}
