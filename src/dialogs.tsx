import type { Context } from "@opencode/plugin/tui/plugin";
import type {
	DecisionView,
	HypothesisView,
	Inspection,
	MemoryView,
} from "./rpc.js";
import { TEMPLATE_NAMES, TEMPLATES } from "./templates.js";
import type { TuiStore } from "./tui-state.js";
import {
	ActionChip,
	bar,
	Divider,
	resolvePalette,
	type Tone,
} from "./tui-theme.js";

export async function confirmAndRun(
	ctx: Context,
	store: TuiStore,
	sessionID: string,
	opts: {
		title: string;
		message: string;
		command: string;
		confirmLabel?: string;
	},
): Promise<boolean> {
	if (ctx.ui?.dialog?.confirm) {
		const accepted = await ctx.ui.dialog.confirm({
			title: opts.title,
			message: opts.message,
			label: {
				confirm: opts.confirmLabel ?? "Confirm",
				cancel: "Cancel",
			},
		});
		if (!accepted) return false;
	}
	await store.runAction(sessionID, opts.command);
	return true;
}

export function showNoticeDialog(
	ctx: Context,
	store: TuiStore,
	opts: {
		title: string;
		message: string;
		error?: boolean;
		sessionID?: string;
	},
): void {
	const dialog = ctx.ui?.dialog;
	if (!dialog) return;
	if (!dialog.show) {
		void dialog.alert?.({ title: opts.title, message: opts.message });
		return;
	}
	const palette = resolvePalette(ctx.theme);
	const tone = opts.error ? "warning" : "info";
	const accent = palette.feedback[tone].fg;
	const lines = opts.message.split("\n");

	dialog.set?.({
		size: lines.length > 14 ? "large" : "medium",
		centered: true,
	});
	dialog.show(() => (
		<box
			flexDirection="column"
			width="100%"
			paddingLeft={1}
			paddingRight={1}
			gap={1}
		>
			<box flexDirection="row" justifyContent="space-between">
				<text fg={accent}>
					<b>{`${opts.error ? "▲" : "◆"} ${opts.title}`}</b>
				</text>
				<ActionChip
					label="[Esc]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
			<Divider palette={palette} width={56} />
			<scrollbox maxHeight={20} width="100%">
				<box flexDirection="column" width="100%">
					{lines.map((raw) => {
						const trimmed = raw.trim();
						if (!trimmed) return <text> </text>;
						const isChecked = trimmed.startsWith("✓");
						const isActive = trimmed.startsWith("●");
						const isPending = trimmed.startsWith("○");
						const isWarn = trimmed.startsWith("▲");
						const isCmd = trimmed.startsWith("/ocpt");
						const isSection =
							!raw.startsWith(" ") &&
							!trimmed.includes("·") &&
							!trimmed.includes(":") &&
							trimmed.length < 36;
						const fg = isChecked
							? palette.feedback.success.fg
							: isWarn
								? palette.feedback.warning.fg
								: isActive || isCmd
									? palette.feedback.info.fg
									: isPending
										? palette.muted
										: palette.text;
						return (
							<text fg={fg} wrapMode="word">
								{isSection ? <b>{raw}</b> : raw}
							</text>
						);
					})}
				</box>
			</scrollbox>
			<Divider palette={palette} width={56} />
			<box flexDirection="row" justifyContent="space-between">
				<box flexDirection="row" gap={1}>
					{typeof ctx.ui?.panel?.open === "function" && (
						<ActionChip
							label="[Open Mission Control]"
							palette={palette}
							tone="info"
							onClick={() => {
								dialog.clear();
								store.openPanel("overview");
							}}
						/>
					)}
				</box>
				<ActionChip
					label="[Close]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
		</box>
	));
}

function statusTone(status: string): Tone {
	switch (status) {
		case "verified":
		case "confirmed":
		case "completed":
		case "active":
			return "success";
		case "stale":
		case "disputed":
		case "challenged":
		case "needs_review":
			return "warning";
		case "rejected":
		case "failed":
		case "interrupted":
			return "error";
		default:
			return "info";
	}
}

export function showMemoryDetailDialog(
	ctx: Context,
	store: TuiStore,
	sessionID: string,
	memory: MemoryView,
	allMemories: MemoryView[],
): void {
	const dialog = ctx.ui?.dialog;
	if (!dialog) return;
	if (!dialog.show) {
		void dialog.alert?.({
			title: `Memory · ${memory.id}`,
			message: `${memory.title}\n\n${memory.content}`,
		});
		return;
	}
	const palette = resolvePalette(ctx.theme);
	const tone = statusTone(memory.status);
	const accent = palette.feedback[tone].fg;
	const pct = Math.round(memory.confidence * 100);
	const contradicts = memory.contradictsIds.map((cid) => {
		const found = allMemories.find((m) => m.id === cid);
		return found ? `${cid}: ${found.title}` : cid;
	});

	dialog.set?.({ size: "large", centered: true });
	dialog.show(() => (
		<box
			flexDirection="column"
			width="100%"
			paddingLeft={1}
			paddingRight={1}
			gap={1}
		>
			<box flexDirection="row" justifyContent="space-between">
				<text fg={accent} wrapMode="none" truncate>
					<b>{`◆ Memory · ${memory.category} · ${memory.status.toUpperCase()}`}</b>
				</text>
				<ActionChip
					label="[Esc]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
			<Divider palette={palette} width={58} />
			<scrollbox maxHeight={18} width="100%">
				<box flexDirection="column" gap={1} width="100%">
					<text fg={palette.text} wrapMode="word">
						<b>{memory.title}</b>
					</text>
					<text fg={palette.text} wrapMode="word">
						{memory.content}
					</text>
					<text fg={palette.muted} wrapMode="none">
						{`Confidence ${bar(pct, 100, 8)} ${pct}%${memory.outcome ? ` · outcome: ${memory.outcome}` : ""} · ${memory.id}`}
					</text>
					{Boolean(memory.staleReason) && (
						<text fg={palette.feedback.warning.fg} wrapMode="word">
							{`▲ Stale warning: ${memory.staleReason}`}
						</text>
					)}
					{contradicts.length > 0 && (
						<box
							flexDirection="column"
							border={["left"]}
							borderStyle="single"
							borderColor={palette.feedback.warning.fg}
							paddingLeft={1}
						>
							<text fg={palette.feedback.warning.fg}>
								<b>Contradictions (requires review)</b>
							</text>
							{contradicts.map((c) => (
								<text fg={palette.text} wrapMode="word">
									{`▲ ${c}`}
								</text>
							))}
						</box>
					)}
					<box flexDirection="column">
						<text fg={palette.text}>
							<b>Evidence & Provenance</b>
						</text>
						{memory.evidence.length > 0 ? (
							memory.evidence.map((ev) => (
								<text fg={palette.muted} wrapMode="word">
									{`· [${ev.provenance ?? ev.type}] ${ev.reference}${ev.summary ? ` — ${ev.summary}` : ""}`}
								</text>
							))
						) : (
							<text fg={palette.faint}>
								No direct evidence attached (provisional).
							</text>
						)}
					</box>
					{memory.files.length > 0 && (
						<text fg={palette.muted} wrapMode="word">
							{`Files: ${memory.files.join(", ")}`}
						</text>
					)}
					{memory.tags.length > 0 && (
						<text fg={palette.faint} wrapMode="word">
							{`Tags: ${memory.tags.join(" · ")}`}
						</text>
					)}
				</box>
			</scrollbox>
			<Divider palette={palette} width={58} />
			<box flexDirection="row" justifyContent="space-between" flexWrap="wrap">
				<box flexDirection="row" gap={1} flexWrap="wrap">
					{memory.status === "disputed" && memory.contradictsIds.length > 0 && (
						<ActionChip
							label="[Keep This (Resolve)]"
							palette={palette}
							tone="success"
							onClick={() => {
								const dropId = memory.contradictsIds[0];
								if (!dropId) return;
								dialog.clear();
								void confirmAndRun(ctx, store, sessionID, {
									title: "Resolve Contradiction?",
									message: `Keep "${memory.title}" (${memory.id}) as authoritative and supersede ${dropId}?`,
									command: `memory resolve ${memory.id} ${dropId} Resolved via Mission Control`,
									confirmLabel: "Keep This",
								});
							}}
						/>
					)}
					{memory.status === "stale" && (
						<ActionChip
							label="[Verify Fresh]"
							palette={palette}
							tone="info"
							onClick={() => {
								dialog.clear();
								void store.runAction(sessionID, `memory verify ${memory.id}`);
							}}
						/>
					)}
					<ActionChip
						label="[Forget Memory]"
						palette={palette}
						tone="error"
						onClick={() => {
							dialog.clear();
							void confirmAndRun(ctx, store, sessionID, {
								title: "Forget Project Brain Memory?",
								message: `Permanently remove "${memory.title}" (${memory.id}) from Project Brain?`,
								command: `memory forget ${memory.id}`,
								confirmLabel: "Forget",
							});
						}}
					/>
				</box>
				<ActionChip
					label="[Close]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
		</box>
	));
}

export function showMilestoneDetailDialog(
	ctx: Context,
	step: NonNullable<Inspection["task"]>["plan"][number],
	plan: NonNullable<Inspection["task"]>["plan"],
): void {
	const dialog = ctx.ui?.dialog;
	if (!dialog) return;
	if (!dialog.show) {
		void dialog.alert?.({
			title: `Milestone #${step.index + 1}`,
			message: step.label,
		});
		return;
	}
	const palette = resolvePalette(ctx.theme);
	const tone: Tone = step.done ? "success" : step.ready ? "info" : "warning";
	const stateLabel = step.done ? "Completed" : step.ready ? "Ready" : "Blocked";
	const dependents = plan.filter((p) => p.depends.includes(step.index));

	dialog.set?.({ size: "medium", centered: true });
	dialog.show(() => (
		<box
			flexDirection="column"
			width="100%"
			paddingLeft={1}
			paddingRight={1}
			gap={1}
		>
			<box flexDirection="row" justifyContent="space-between">
				<text fg={palette.feedback[tone].fg}>
					<b>{`◆ Milestone #${step.index + 1} · ${stateLabel}`}</b>
				</text>
				<ActionChip
					label="[Esc]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
			<Divider palette={palette} width={52} />
			<text fg={palette.text} wrapMode="word">
				<b>{step.label}</b>
			</text>
			<text fg={palette.muted}>{`Risk: ${step.risk.toUpperCase()}`}</text>
			<box flexDirection="column">
				<text fg={palette.text}>
					<b>Dependencies</b>
				</text>
				{step.depends.length > 0 ? (
					step.depends.map((depIdx) => {
						const dep = plan[depIdx];
						return (
							<text
								fg={
									dep?.done
										? palette.feedback.success.fg
										: palette.feedback.warning.fg
								}
								wrapMode="word"
							>
								{`${dep?.done ? "✓" : "○"} #${depIdx + 1} ${dep?.label ?? "Unknown"}`}
							</text>
						);
					})
				) : (
					<text fg={palette.faint}>None (can start immediately)</text>
				)}
			</box>
			{dependents.length > 0 && (
				<box flexDirection="column">
					<text fg={palette.text}>
						<b>Unblocks</b>
					</text>
					{dependents.map((d) => (
						<text fg={palette.muted} wrapMode="word">
							{`→ #${d.index + 1} ${d.label}`}
						</text>
					))}
				</box>
			)}
			<Divider palette={palette} width={52} />
			<box flexDirection="row" justifyContent="flex-end">
				<ActionChip
					label="[Close]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
		</box>
	));
}

export function showHypothesisDetailDialog(
	ctx: Context,
	h: HypothesisView,
): void {
	const dialog = ctx.ui?.dialog;
	if (!dialog) return;
	if (!dialog.show) {
		void dialog.alert?.({
			title: `Hypothesis ${h.id}`,
			message: h.claim,
		});
		return;
	}
	const palette = resolvePalette(ctx.theme);
	const tone = statusTone(h.status);
	const pct = Math.round(h.confidence * 100);

	dialog.set?.({ size: "medium", centered: true });
	dialog.show(() => (
		<box
			flexDirection="column"
			width="100%"
			paddingLeft={1}
			paddingRight={1}
			gap={1}
		>
			<box flexDirection="row" justifyContent="space-between">
				<text fg={palette.feedback[tone].fg}>
					<b>{`◆ Hypothesis ${h.id} · ${h.status.toUpperCase()}`}</b>
				</text>
				<ActionChip
					label="[Esc]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
			<Divider palette={palette} width={54} />
			<scrollbox maxHeight={16} width="100%">
				<box flexDirection="column" gap={1} width="100%">
					<text fg={palette.text} wrapMode="word">
						<b>{h.claim}</b>
					</text>
					<text fg={palette.muted}>
						{`Confidence ${bar(pct, 100, 8)} ${pct}%`}
					</text>
					{Boolean(h.rejectionReason) && (
						<text fg={palette.feedback.error.fg} wrapMode="word">
							{`✕ Rejection reason: ${h.rejectionReason}`}
						</text>
					)}
					{Boolean(h.nextAction) && (
						<text fg={palette.feedback.info.fg} wrapMode="word">
							{`▶ Next check: ${h.nextAction}`}
						</text>
					)}
					{(h.evidence?.length ?? 0) > 0 && (
						<box flexDirection="column">
							<text fg={palette.feedback.success.fg}>
								<b>Supporting Evidence</b>
							</text>
							{(h.evidence ?? []).map((e) => (
								<text fg={palette.muted} wrapMode="word">
									{`+ ${e}`}
								</text>
							))}
						</box>
					)}
					{(h.contradictingEvidence?.length ?? 0) > 0 && (
						<box flexDirection="column">
							<text fg={palette.feedback.error.fg}>
								<b>Contradicting Evidence</b>
							</text>
							{(h.contradictingEvidence ?? []).map((e) => (
								<text fg={palette.muted} wrapMode="word">
									{`- ${e}`}
								</text>
							))}
						</box>
					)}
				</box>
			</scrollbox>
			<Divider palette={palette} width={54} />
			<box flexDirection="row" justifyContent="flex-end">
				<ActionChip
					label="[Close]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
		</box>
	));
}

export function showDecisionDetailDialog(ctx: Context, d: DecisionView): void {
	const dialog = ctx.ui?.dialog;
	if (!dialog) return;
	if (!dialog.show) {
		void dialog.alert?.({
			title: `Decision ${d.id}`,
			message: `${d.choice}\n\n${d.rationale}`,
		});
		return;
	}
	const palette = resolvePalette(ctx.theme);
	const tone = statusTone(d.status);
	const pct = Math.round(d.confidence * 100);

	dialog.set?.({ size: "medium", centered: true });
	dialog.show(() => (
		<box
			flexDirection="column"
			width="100%"
			paddingLeft={1}
			paddingRight={1}
			gap={1}
		>
			<box flexDirection="row" justifyContent="space-between">
				<text fg={palette.feedback[tone].fg}>
					<b>{`◆ Decision ${d.id} · ${d.status.toUpperCase()}`}</b>
				</text>
				<ActionChip
					label="[Esc]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
			<Divider palette={palette} width={54} />
			<scrollbox maxHeight={16} width="100%">
				<box flexDirection="column" gap={1} width="100%">
					<text fg={palette.text} wrapMode="word">
						<b>{d.choice}</b>
					</text>
					<text fg={palette.muted} wrapMode="word">
						{`Rationale: ${d.rationale}`}
					</text>
					<text fg={palette.faint}>
						{`Confidence ${pct}%${d.supersededBy ? ` · superseded by ${d.supersededBy}` : ""}`}
					</text>
					{d.alternatives.length > 0 && (
						<box flexDirection="column">
							<text fg={palette.text}>
								<b>Alternatives Considered</b>
							</text>
							{d.alternatives.map((a) => (
								<text fg={palette.muted} wrapMode="word">
									{`· ${a}`}
								</text>
							))}
						</box>
					)}
					{d.consequences.length > 0 && (
						<box flexDirection="column">
							<text fg={palette.text}>
								<b>Consequences</b>
							</text>
							{d.consequences.map((c) => (
								<text fg={palette.muted} wrapMode="word">
									{`· ${c}`}
								</text>
							))}
						</box>
					)}
					{d.evidence.length > 0 && (
						<box flexDirection="column">
							<text fg={palette.feedback.success.fg}>
								<b>Supporting Evidence</b>
							</text>
							{d.evidence.map((e) => (
								<text fg={palette.muted} wrapMode="word">
									{`✓ ${e}`}
								</text>
							))}
						</box>
					)}
				</box>
			</scrollbox>
			<Divider palette={palette} width={54} />
			<box flexDirection="row" justifyContent="flex-end">
				<ActionChip
					label="[Close]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
		</box>
	));
}

export function showDelegationDetailDialog(
	ctx: Context,
	d: Inspection["delegations"][number],
): void {
	const dialog = ctx.ui?.dialog;
	if (!dialog) return;
	if (!dialog.show) {
		void dialog.alert?.({
			title: `Specialist · ${d.role}`,
			message: d.summary ?? d.goal,
		});
		return;
	}
	const palette = resolvePalette(ctx.theme);
	const tone = statusTone(d.status);

	dialog.set?.({ size: "large", centered: true });
	dialog.show(() => (
		<box
			flexDirection="column"
			width="100%"
			paddingLeft={1}
			paddingRight={1}
			gap={1}
		>
			<box flexDirection="row" justifyContent="space-between">
				<text fg={palette.feedback[tone].fg}>
					<b>{`◆ ${d.role} · ${d.status.toUpperCase()}${d.evidenceQuality ? ` · evidence:${d.evidenceQuality}` : ""}`}</b>
				</text>
				<ActionChip
					label="[Esc]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
			<Divider palette={palette} width={58} />
			<scrollbox maxHeight={18} width="100%">
				<box flexDirection="column" gap={1} width="100%">
					<text fg={palette.text} wrapMode="word">
						<b>{`Objective: ${d.goal}`}</b>
					</text>
					{d.scope.length > 0 && (
						<text fg={palette.faint} wrapMode="word">
							{`Scope: ${d.scope.join(", ")}`}
						</text>
					)}
					{Boolean(d.summary) && (
						<text fg={palette.text} wrapMode="word">
							{d.summary}
						</text>
					)}
					{d.findings.length > 0 && (
						<box flexDirection="column">
							<text fg={palette.text}>
								<b>Findings</b>
							</text>
							{d.findings.map((f) => (
								<text fg={palette.muted} wrapMode="word">
									{`· ${f}`}
								</text>
							))}
						</box>
					)}
					{d.evidence.length > 0 && (
						<box flexDirection="column">
							<text fg={palette.feedback.success.fg}>
								<b>Evidence</b>
							</text>
							{d.evidence.map((e) => (
								<text fg={palette.muted} wrapMode="word">
									{`✓ ${e}`}
								</text>
							))}
						</box>
					)}
					{d.risks.length > 0 && (
						<box flexDirection="column">
							<text fg={palette.feedback.warning.fg}>
								<b>Risks</b>
							</text>
							{d.risks.map((rk) => (
								<text fg={palette.muted} wrapMode="word">
									{`▲ ${rk}`}
								</text>
							))}
						</box>
					)}
					{d.recommendations.length > 0 && (
						<box flexDirection="column">
							<text fg={palette.feedback.info.fg}>
								<b>Recommendations</b>
							</text>
							{d.recommendations.map((rec) => (
								<text fg={palette.muted} wrapMode="word">
									{`→ ${rec}`}
								</text>
							))}
						</box>
					)}
					{d.unresolvedQuestions.length > 0 && (
						<box flexDirection="column">
							<text fg={palette.feedback.warning.fg}>
								<b>Unresolved Questions</b>
							</text>
							{d.unresolvedQuestions.map((q) => (
								<text fg={palette.muted} wrapMode="word">
									{`? ${q}`}
								</text>
							))}
						</box>
					)}
				</box>
			</scrollbox>
			<Divider palette={palette} width={58} />
			<box flexDirection="row" justifyContent="flex-end">
				<ActionChip
					label="[Close]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
		</box>
	));
}

export async function openStartDialog(
	ctx: Context,
	store: TuiStore,
	sessionID: string,
): Promise<void> {
	if (!ctx.ui?.dialog?.prompt) return;
	let templateFlag = "";
	if (ctx.ui.dialog.select) {
		const picked = await ctx.ui.dialog.select({
			title: "OCPT · Objective Template",
			placeholder: "Choose a workflow preset or Custom…",
			options: [
				{
					title: "Custom / Freeform",
					value: "",
					description: "Plain text, JSON, @SPEC.md, or @issue://owner/repo/42",
					category: "Templates",
				},
				...TEMPLATE_NAMES.map((name) => ({
					title: TEMPLATES[name].label,
					value: name,
					description: TEMPLATES[name].description,
					category: "Templates",
				})),
			],
		});
		if (picked === undefined) return;
		if (picked) templateFlag = `--template ${picked} `;
	}
	const objective = await ctx.ui.dialog.prompt({
		title: "OCPT · Start Objective",
		description:
			"Describe the goal, or pass @SPEC.md / @issue://owner/repo/42.",
		placeholder: "e.g. Refactor auth middleware and add integration tests",
	});
	const trimmed = objective?.trim();
	if (!trimmed) return;
	await store.runAction(sessionID, `start ${templateFlag}${trimmed}`);
}

export async function openAttestDialog(
	ctx: Context,
	store: TuiStore,
	sessionID: string,
	index: number,
	criterionLabel: string,
): Promise<void> {
	if (!ctx.ui?.dialog?.prompt) return;
	const evidence = await ctx.ui.dialog.prompt({
		title: `OCPT · Attest Criterion [${index}]`,
		description: `Record manual verification evidence for: ${criterionLabel}`,
		placeholder:
			"e.g. Verified manually in staging terminal; all edge cases pass",
	});
	const trimmed = evidence?.trim();
	if (!trimmed) return;
	await store.runAction(sessionID, `attest ${index} ${trimmed}`);
}

export async function openAmendDialog(
	ctx: Context,
	store: TuiStore,
	sessionID: string,
	currentSource?: string,
): Promise<void> {
	if (!ctx.ui?.dialog?.prompt) return;
	const replacement = await ctx.ui.dialog.prompt({
		title: "OCPT · Amend Paused Objective",
		description:
			"Provide replacement objective text, JSON, or @SPEC.md / @issue://… (pause first if active).",
		placeholder: currentSource
			? `@${currentSource}`
			: "Updated objective or @SPEC.md",
		value: currentSource ? `@${currentSource}` : "",
	});
	const trimmed = replacement?.trim();
	if (!trimmed) return;
	await store.runAction(sessionID, `amend ${trimmed}`);
}

export async function openAddMemoryDialog(
	ctx: Context,
	store: TuiStore,
	sessionID: string,
): Promise<void> {
	if (!ctx.ui?.dialog?.prompt) return;
	let category = "convention";
	if (ctx.ui.dialog.select) {
		const picked = await ctx.ui.dialog.select({
			title: "Project Brain · Memory Category",
			placeholder: "Choose a category for this workspace fact…",
			options: [
				{
					title: "Decision",
					value: "decision",
					description: "Architectural or design choice",
					category: "Categories",
				},
				{
					title: "Constraint",
					value: "constraint",
					description: "Invariant, API boundary, or non-negotiable rule",
					category: "Categories",
				},
				{
					title: "Convention",
					value: "convention",
					description: "Coding, naming, or workflow standard",
					category: "Categories",
				},
				{
					title: "Architecture",
					value: "architecture",
					description: "Module layout or dependency contract",
					category: "Categories",
				},
				{
					title: "Known Issue",
					value: "known_issue",
					description: "Recurring pitfall or sharp edge",
					category: "Categories",
				},
				{
					title: "Testing",
					value: "testing",
					description: "Verification command or test fixture note",
					category: "Categories",
				},
				{
					title: "Lesson",
					value: "lesson",
					description: "Verified takeaway from prior work",
					category: "Categories",
				},
			],
		});
		if (!picked) return;
		category = picked;
	}
	const title = await ctx.ui.dialog.prompt({
		title: `Project Brain · New ${category} Title`,
		description: "Short summary title for this workspace memory.",
		placeholder: "e.g. Never mutate system prompt prefix",
	});
	if (!title?.trim()) return;
	const content = await ctx.ui.dialog.prompt({
		title: `Project Brain · ${title.trim().slice(0, 48)}`,
		description: "Authoritative details and rationale (never include secrets).",
		placeholder: "Explain the rule, invariant, or verified finding…",
	});
	if (!content?.trim()) return;
	await store.runAction(
		sessionID,
		`memory add ${category} ${title.trim()} :: ${content.trim()}`,
	);
}

export async function openResolveConflictDialog(
	ctx: Context,
	store: TuiStore,
	sessionID: string,
	taskIds: readonly [string, string],
	roles: readonly [string, string],
): Promise<void> {
	if (!ctx.ui?.dialog?.prompt) return;
	const resolution = await ctx.ui.dialog.prompt({
		title: `Resolve Conflict · ${roles[0]} vs ${roles[1]}`,
		description: `Record the authoritative decision reconciling ${taskIds[0]} and ${taskIds[1]}.`,
		placeholder: "e.g. Adopt Reviewer's safer boundary check and add unit test",
	});
	const trimmed = resolution?.trim();
	if (!trimmed) return;
	await store.runAction(
		sessionID,
		`resolve ${taskIds[0]} ${taskIds[1]} ${trimmed}`,
	);
}

export function showShortcutsDialog(ctx: Context): void {
	const dialog = ctx.ui?.dialog;
	if (!dialog) return;
	const lines = [
		"Mission Control Panel Shortcuts (when panel is open):",
		"  1  Overview tab       4  Specialists tab",
		"  2  Plan tab           5  Telemetry tab",
		"  3  Brain tab          6  History tab",
		"  ?  Show this shortcuts guide",
		"",
		"Command Palette Actions:",
		"  OCPT: Toggle Mission Control Panel",
		"  OCPT: Quick Actions…",
		"  OCPT: Start New Objective… (with template picker)",
		"  OCPT: Pause or Resume Objective",
		"  OCPT: Switch Execution Mode…",
		"  OCPT: Manage Specialists…",
		"",
		"Slash Commands:",
		"  /ocpt start [--template bugfix|feature|refactor|audit|migration] <goal>",
		"  /ocpt export [task-id] [@report.md] · /ocpt resolve <idA> <idB> <why>",
		"  /ocpt memory [add|search|verify|resolve|prune --apply|export|import]",
		"  /ocpt history archive [keepRecent]",
	];
	if (!dialog.show) {
		void dialog.alert?.({
			title: "OCPT · Keyboard Shortcuts & Guide",
			message: lines.join("\n"),
		});
		return;
	}
	const palette = resolvePalette(ctx.theme);
	dialog.show(() => (
		<box
			flexDirection="column"
			width="100%"
			backgroundColor={palette.surface}
			paddingLeft={2}
			paddingRight={2}
			paddingTop={1}
			paddingBottom={1}
			gap={1}
		>
			<text fg={palette.text}>
				<b>◆ OCPT · Shortcuts & Quick Reference</b>
			</text>
			<Divider palette={palette} width={58} />
			<scrollbox maxHeight={18} width="100%">
				<box flexDirection="column">
					{lines.map((row) => (
						<text
							fg={row.endsWith(":") ? palette.text : palette.muted}
							wrapMode="word"
						>
							{row.endsWith(":") ? <b>{row}</b> : row || " "}
						</text>
					))}
				</box>
			</scrollbox>
			<Divider palette={palette} width={58} />
			<box flexDirection="row" justifyContent="flex-end">
				<ActionChip
					label="[Close]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
		</box>
	));
}

export async function openModeDialog(
	ctx: Context,
	store: TuiStore,
	sessionID: string,
): Promise<void> {
	if (!ctx.ui?.dialog?.select) return;
	const selected = await ctx.ui.dialog.select({
		title: "OCPT · Execution Mode",
		placeholder: "Choose persistence and verification depth…",
		options: [
			{
				title: "Deep",
				value: "deep",
				description: "Focused work (up to 6 cycles), thorough reasoning",
				category: "Modes",
			},
			{
				title: "Balanced",
				value: "balanced",
				description: "Targeted multi-cycle execution (up to 3 cycles)",
				category: "Modes",
			},
			{
				title: "Maximum",
				value: "maximum",
				description: "Extended persistence (up to 10 cycles + scheduled wake)",
				category: "Modes",
			},
		],
	});
	if (selected) {
		await store.runAction(sessionID, `mode ${selected}`);
	}
}

export async function openSpecialistsDialog(
	ctx: Context,
	store: TuiStore,
	sessionID: string,
): Promise<void> {
	if (!ctx.ui?.dialog?.select) return;
	const sub = store.subscribeInspect(sessionID, store.directoryFor(sessionID));
	await sub.refresh();
	const data = sub.inspection();
	sub.release();

	const items = data?.specialists.items ?? [
		{ name: "ArchGuard", state: "ready" as const, uses: ["graph", "inspect"] },
		{
			name: "ReviewPilot",
			state: "ready" as const,
			uses: ["shell", "inspect"],
		},
		{ name: "TestMind", state: "ready" as const, uses: ["search", "shell"] },
		{ name: "DevFlow", state: "ready" as const, uses: ["shell", "parallel"] },
		{
			name: "SupplyGuard",
			state: "ready" as const,
			uses: ["read", "shell"],
		},
		{ name: "AgentScope", state: "ready" as const, uses: [] },
	];

	const chosen = await ctx.ui.dialog.select({
		title: "OCPT · Specialists",
		placeholder: "Select a specialist to toggle…",
		options: [
			{
				title: `Auto Intent Routing (${data?.specialists.auto ? "ON" : "OFF"})`,
				value: data?.specialists.auto ? "auto off" : "auto on",
				description: "Automatically enable specialists when prompts match",
				category: "Routing",
			},
			...items.map((item) => ({
				title: `${item.state === "active" ? "●" : item.state === "disabled" ? "✕" : "○"} ${item.name}`,
				value:
					item.state === "active"
						? `disable ${item.name}`
						: `enable ${item.name}`,
				description: `${item.state.toUpperCase()}${item.uses.length ? ` · ${item.uses.join(", ")}` : " · telemetry"}`,
				category: "Specialists",
			})),
		],
	});
	if (chosen) {
		await store.runAction(sessionID, chosen);
	}
}

export async function openQuickMenu(
	ctx: Context,
	store: TuiStore,
	sessionID: string,
): Promise<void> {
	if (!ctx.ui?.dialog?.select) return;
	const sub = store.subscribeCard(sessionID, store.directoryFor(sessionID));
	await sub.refresh();
	const card = sub.card();
	sub.release();
	const t = card?.task;

	const options: Array<{
		title: string;
		value: string;
		description: string;
		category: string;
	}> = [
		{
			title: "Open Mission Control · Overview",
			value: "panel:overview",
			description: "Live objective status, phase, blockers & next action",
			category: "Views",
		},
		{
			title: "Open Mission Control · Plan",
			value: "panel:plan",
			description: "Inspect milestones, dependencies & verification evidence",
			category: "Views",
		},
		{
			title: "Open Project Brain & Cognitive View",
			value: "panel:brain",
			description: "Search memories, provenance, contradictions & hypotheses",
			category: "Views",
		},
		{
			title: "Open AgentScope Telemetry",
			value: "panel:telemetry",
			description: "Cache sparkline, token breakdown & tool latency",
			category: "Views",
		},
	];

	if (!t || (!t.canPause && !t.canResume)) {
		options.push({
			title: "Start New Objective…",
			value: "dialog:start",
			description: "Begin a persistent OCPT objective in this session",
			category: "Objective",
		});
	}
	if (t?.canPause) {
		options.push({
			title: "Pause Objective",
			value: "cmd:pause",
			description: "Save a checkpoint and pause automatic continuation",
			category: "Objective",
		});
	}
	if (t?.canResume) {
		options.push({
			title: "Resume Objective",
			value: "cmd:resume",
			description: "Continue the paused or interrupted objective",
			category: "Objective",
		});
	}
	if (t?.canVerify) {
		options.push({
			title: "Verify Criteria",
			value: "cmd:verify",
			description: "Check remaining acceptance criteria with proof receipts",
			category: "Objective",
		});
	}
	if (t?.canStop) {
		options.push({
			title: "Switch Execution Mode…",
			value: "dialog:mode",
			description: `Current mode: ${t.mode}`,
			category: "Objective",
		});
		options.push({
			title: "Stop & Cancel Objective",
			value: "confirm:stop",
			description: "Cancel current task and archive it in history",
			category: "Objective",
		});
	}

	options.push({
		title: "Manage Specialists…",
		value: "dialog:specialists",
		description: card?.active.length
			? `Active: ${card.active.join(", ")}`
			: "Enable or disable ArchGuard, TestMind, ReviewPilot, and more",
		category: "Tools",
	});

	const choice = await ctx.ui.dialog.select({
		title: "OCPT · Quick Actions",
		placeholder: "Choose an OCPT action…",
		options,
	});
	if (!choice) return;
	if (choice === "panel:overview") store.openPanel("overview");
	else if (choice === "panel:plan") store.openPanel("plan");
	else if (choice === "panel:brain") store.openPanel("brain");
	else if (choice === "panel:telemetry") store.openPanel("telemetry");
	else if (choice === "dialog:start")
		await openStartDialog(ctx, store, sessionID);
	else if (choice === "dialog:mode")
		await openModeDialog(ctx, store, sessionID);
	else if (choice === "dialog:specialists")
		await openSpecialistsDialog(ctx, store, sessionID);
	else if (choice === "confirm:stop") {
		await confirmAndRun(ctx, store, sessionID, {
			title: "Cancel Active Objective?",
			message:
				"Stop and cancel the current OCPT objective? Completed checkpoints will remain in history.",
			command: "stop",
			confirmLabel: "Cancel Task",
		});
	} else if (choice.startsWith("cmd:")) {
		await store.runAction(sessionID, choice.slice(4));
	}
}
