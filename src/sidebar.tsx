import type { Context } from "@opencode/plugin/tui/plugin";
import type { JSX } from "@opentui/solid";
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { Card } from "./rpc.js";
import { createTuiStore, type SidebarTab, type TuiStore } from "./tui-state.js";
import {
	ActionChip,
	complexityTone,
	meter,
	resolvePalette,
	sparkline,
	toneGlyph,
} from "./tui-theme.js";

const TABS: readonly { id: SidebarTab; label: string }[] = [
	{ id: "overview", label: "Now" },
	{ id: "plan", label: "Plan" },
	{ id: "brain", label: "Brain" },
	{ id: "tools", label: "Tools" },
];

export function sidebar(
	ctx: Context,
	input: { readonly sessionID: string },
	sharedStore?: TuiStore,
): JSX.Element {
	const store = sharedStore ?? createTuiStore(ctx);
	const [cardAccessor, setCardAccessor] = createSignal<() => Card | undefined>(
		() => undefined,
	);
	const [collapsed, setCollapsed] = createSignal(false);
	const location = createMemo(
		() =>
			ctx.data?.session?.get(input.sessionID)?.location?.directory ??
			ctx.location?.directory,
	);

	createEffect(() => {
		const sessionID = input.sessionID;
		const directory = location();
		setCollapsed(false);
		const sub = store.subscribeCard(sessionID, directory);
		setCardAccessor(() => sub.card);
		onCleanup(() => {
			sub.release();
		});
	});

	if (!sharedStore) {
		onCleanup(() => store.dispose());
	}

	// tsc's JSX runtime uses accessors for reactive OpenTUI children.
	return createMemo(() => {
		const data = cardAccessor()();
		if (!data || (!data.task && !data.active.length)) return null;
		const t = data.task;
		const palette = resolvePalette(ctx.theme);
		const tone = t?.tone ?? "info";
		const accent = palette.feedback[tone].fg;
		const badgeBg = palette.feedback[tone].bg;
		const tokens = ctx.data?.session?.get(input.sessionID)?.tokens;
		const total = tokens
			? tokens.input + tokens.cache.read + tokens.cache.write
			: 0;
		const compact = collapsed();
		const tab = store.sidebarTab();
		const hasPanel = Boolean(ctx.ui?.panel?.open);
		const hasActions = Boolean(
			(ctx.client.rpc as unknown as () => { action?: unknown }) &&
				t &&
				(t.canPause || t.canResume || t.canVerify),
		);
		const glyph = toneGlyph(tone, t?.label);
		const spark = sparkline(t?.sparkline);
		const busy = store.busyAction();

		return (
			<box
				flexDirection="column"
				width="100%"
				flexShrink={0}
				marginBottom={1}
				border={["left"]}
				borderStyle="heavy"
				borderColor={accent}
				backgroundColor={palette.surface}
				paddingLeft={1}
				paddingRight={1}
			>
				{/* biome-ignore lint/a11y/noStaticElementInteractions: OpenTUI boxes are native terminal controls, not HTML. */}
				<box
					flexDirection="row"
					justifyContent="space-between"
					onMouseDown={(e) => {
						if (e.button === 0) setCollapsed(!compact);
					}}
				>
					<text fg={palette.text} wrapMode="none">
						<b>{compact ? "▸" : "▾"} OCPT</b>
					</text>
					<box backgroundColor={badgeBg}>
						<text fg={accent} wrapMode="none">
							{`${glyph} ${t?.label ?? "Specialists"}`}
						</text>
					</box>
				</box>

				{!compact && t && tab === "overview" && (
					<box flexDirection="column" width="100%">
						<text fg={palette.text} wrapMode="word" maxHeight={2} truncate>
							{t.objective}
						</text>
						<text fg={palette.muted} wrapMode="none" truncate>
							{[t.mode, `Cycle ${t.cycle}/${t.limit}`, t.phase]
								.filter(Boolean)
								.join(" · ")}
						</text>
						{t.steps > 0 && (
							<text fg={accent} wrapMode="none" truncate>
								{`Steps   ${meter(t.done, t.steps)}  ${t.done}/${t.steps}`}
							</text>
						)}
						<text
							fg={
								(t.staleCriteria ?? 0) > 0
									? palette.feedback.warning.fg
									: t.verified === t.criteria
										? palette.feedback.success.fg
										: palette.muted
							}
							wrapMode="none"
							truncate
						>
							{`Checks  ${meter(t.verified, t.criteria)}  ${t.verified}/${t.criteria}${t.staleCriteria ? ` · ${t.staleCriteria}!` : ""}`}
						</text>
						{!!t.focus && (
							<text fg={t.hint ? accent : palette.text} maxHeight={2} truncate>
								{t.focus}
							</text>
						)}
						{!!t.hint && (
							<text fg={palette.muted} maxHeight={2} truncate>
								{`↳ ${t.hint}`}
							</text>
						)}
						{data.active.length > 0 && (
							<text fg={accent} truncate wrapMode="none">
								{`◆ ${data.active.join(" · ")}`}
							</text>
						)}
						{((t.hypotheses ?? 0) > 0 ||
							(t.openQuestions ?? 0) > 0 ||
							(t.risksCount ?? 0) > 0 ||
							(t.memories ?? 0) > 0 ||
							(t.delegations ?? 0) > 0 ||
							(t.unresolvedConflicts ?? 0) > 0 ||
							t.complexity === "complex" ||
							t.complexity === "critical") && (
							<text
								fg={
									(t.unresolvedConflicts ?? 0) > 0
										? palette.feedback.warning.fg
										: palette.muted
								}
								truncate
								wrapMode="none"
							>
								{[
									t.complexity === "complex" || t.complexity === "critical"
										? t.complexity
										: "",
									t.hypotheses
										? `Hyp ${t.confirmedHypotheses ?? 0}/${t.hypotheses}`
										: "",
									t.openQuestions ? `?${t.openQuestions}` : "",
									t.risksCount ? `▲${t.risksCount}` : "",
									t.memories ? `Mem ${t.memories}` : "",
									t.delegations
										? `Workers ${t.activeWorkers ?? 0}/${t.delegations}`
										: "",
									t.unresolvedConflicts
										? `Conflicts ${t.unresolvedConflicts}`
										: "",
								]
									.filter(Boolean)
									.join(" · ")}
							</text>
						)}
						{(t.sections > 0 || t.strategy > 0 || t.specChanged) && (
							<text
								fg={t.specChanged ? palette.feedback.warning.fg : palette.muted}
								truncate
								wrapMode="none"
							>
								{[
									t.sections ? `Spec · ${t.sections} parts` : "",
									t.specChanged ? "Changed" : "",
									t.strategy ? `Replans ${t.strategy}` : "",
								]
									.filter(Boolean)
									.join("  ")}
							</text>
						)}
						{(t.recent !== undefined || t.cost !== undefined) && (
							<text
								fg={t.cacheLow ? palette.feedback.warning.fg : palette.muted}
								truncate
								wrapMode="none"
							>
								{[
									t.recent !== undefined
										? `${t.cacheLow ? "Low cache" : "Recent"} ${t.recent.toFixed(1)}%${spark ? ` ${spark}` : ""}`
										: "",
									t.cost !== undefined ? `$${t.cost.toFixed(4)}` : "",
								]
									.filter(Boolean)
									.join(" · ")}
							</text>
						)}
						{!!t.budget && (
							<text fg={palette.muted} maxHeight={2} truncate>
								{t.budget}
							</text>
						)}
					</box>
				)}

				{!compact && t && tab === "plan" && (
					<box flexDirection="column" width="100%">
						<text fg={palette.muted} wrapMode="none" truncate>
							{`Plan ${t.done}/${t.steps} · Checks ${t.verified}/${t.criteria}`}
						</text>
						{t.planPreview?.length ? (
							t.planPreview.map((step) => {
								const icon = step.done ? "✓" : step.ready ? "▶" : "○";
								const color = step.done
									? palette.feedback.success.fg
									: step.ready
										? accent
										: palette.muted;
								const riskTag = step.risk === "high" ? " !" : "";
								return (
									<text fg={color} wrapMode="none" truncate>
										{`${icon} ${step.label}${riskTag}`}
									</text>
								);
							})
						) : (
							<text fg={palette.faint} wrapMode="none" truncate>
								No plan steps yet
							</text>
						)}
						{t.steps > (t.planPreview?.length ?? 0) && (
							<text fg={palette.faint} wrapMode="none" truncate>
								{`+${t.steps - (t.planPreview?.length ?? 0)} more in panel`}
							</text>
						)}
						{t.criteriaPreview?.length ? (
							<box flexDirection="column" marginTop={0}>
								<text fg={palette.faint} wrapMode="none">
									Verification
								</text>
								{t.criteriaPreview.slice(0, 3).map((c) => (
									<text
										fg={
											c.verified ? palette.feedback.success.fg : palette.muted
										}
										wrapMode="none"
										truncate
									>
										{`${c.verified ? "✓" : "○"} ${c.label}`}
									</text>
								))}
							</box>
						) : null}
					</box>
				)}

				{!compact && t && tab === "brain" && (
					<box flexDirection="column" width="100%">
						<text
							fg={palette.feedback[complexityTone(t.complexity)].fg}
							wrapMode="none"
							truncate
						>
							{[
								t.cognitivePhase ? `Phase: ${t.cognitivePhase}` : "Cognitive",
								t.complexity ?? "",
								t.thinkingMode ? `think:${t.thinkingMode}` : "",
							]
								.filter(Boolean)
								.join(" · ")}
						</text>
						{t.activeHypotheses?.length ? (
							t.activeHypotheses.map((h) => (
								<text
									fg={
										h.status === "confirmed"
											? palette.feedback.success.fg
											: palette.text
									}
									wrapMode="none"
									truncate
								>
									{`${h.status === "confirmed" ? "✓" : "◇"} ${Math.round(h.confidence * 100)}% ${h.claim}`}
								</text>
							))
						) : (
							<text fg={palette.faint} wrapMode="none" truncate>
								No active hypotheses
							</text>
						)}
						<text fg={palette.muted} wrapMode="none" truncate>
							{[
								`Memories ${t.memories ?? 0}`,
								`Workers ${t.activeWorkers ?? 0}/${t.delegations ?? 0}`,
							].join(" · ")}
						</text>
					</box>
				)}

				{!compact && t && tab === "tools" && (
					<box flexDirection="column" width="100%">
						<text fg={accent} wrapMode="none" truncate>
							{data.active.length
								? `Active: ${data.active.join(", ")}`
								: "No active specialists"}
						</text>
						{t.recent !== undefined && (
							<text
								fg={t.cacheLow ? palette.feedback.warning.fg : palette.muted}
								wrapMode="none"
								truncate
							>
								{`Cache ${t.recent.toFixed(1)}% ${spark}`}
							</text>
						)}
						{t.cost !== undefined && (
							<text fg={palette.muted} wrapMode="none" truncate>
								{`Cost $${t.cost.toFixed(4)}`}
							</text>
						)}
						{!!t.budget && (
							<text fg={palette.muted} wrapMode="none" truncate>
								{t.budget}
							</text>
						)}
						{hasActions && (
							<box flexDirection="row" gap={1} marginTop={0}>
								{t.canPause && (
									<ActionChip
										label={busy === "pause" ? "…" : "[Pause]"}
										palette={palette}
										tone="warning"
										disabled={Boolean(busy)}
										onClick={() =>
											void store.runAction(input.sessionID, "pause")
										}
									/>
								)}
								{t.canResume && (
									<ActionChip
										label={busy === "resume" ? "…" : "[Resume]"}
										palette={palette}
										tone="success"
										disabled={Boolean(busy)}
										onClick={() =>
											void store.runAction(input.sessionID, "resume")
										}
									/>
								)}
								{t.canVerify && (
									<ActionChip
										label={busy === "verify" ? "…" : "[Verify]"}
										palette={palette}
										tone="info"
										disabled={Boolean(busy)}
										onClick={() =>
											void store.runAction(input.sessionID, "verify")
										}
									/>
								)}
							</box>
						)}
					</box>
				)}

				{!compact && !t && data.active.length > 0 && (
					<text fg={accent} truncate wrapMode="none">
						{`◆ ${data.active.join(" · ")}`}
					</text>
				)}

				{!compact && t && (
					<box flexDirection="row" justifyContent="space-between" marginTop={0}>
						<box flexDirection="row" gap={1}>
							{TABS.map((item) => (
								<ActionChip
									label={item.label}
									palette={palette}
									active={tab === item.id}
									tone={tab === item.id ? tone : undefined}
									onClick={() => store.setSidebarTab(item.id)}
								/>
							))}
						</box>
						{hasPanel && (
							<ActionChip
								label="Panel↗"
								palette={palette}
								tone="info"
								onClick={() => {
									const target =
										tab === "brain"
											? "brain"
											: tab === "tools"
												? "specialists"
												: "plan";
									store.openPanel(target);
								}}
							/>
						)}
					</box>
				)}

				{!compact && (
					<text fg={palette.faint} wrapMode="none" truncate>
						{total && tokens
							? `Cache ${((tokens.cache.read / total) * 100).toFixed(1)}% · `
							: ""}
						/ocpt status
					</text>
				)}
			</box>
		);
	}) as unknown as JSX.Element;
}

export function sidebarFooter(
	ctx: Context,
	input: { readonly sessionID: string },
	store: TuiStore,
): JSX.Element {
	const [cardAccessor, setCardAccessor] = createSignal<() => Card | undefined>(
		() => undefined,
	);
	const location = createMemo(
		() =>
			ctx.data?.session?.get(input.sessionID)?.location?.directory ??
			ctx.location?.directory,
	);

	createEffect(() => {
		const sub = store.subscribeCard(input.sessionID, location());
		setCardAccessor(() => sub.card);
		onCleanup(() => sub.release());
	});

	return createMemo(() => {
		if (!ctx.ui?.panel?.open) return null;
		const palette = resolvePalette(ctx.theme);
		const data = cardAccessor()();
		const t = data?.task;
		const busy = store.busyAction();
		const panelOpen = ctx.ui.panel.current?.()?.name === "ocpt";

		return (
			<box
				flexDirection="row"
				justifyContent="space-between"
				width="100%"
				flexShrink={0}
				paddingLeft={1}
				paddingRight={1}
				backgroundColor={palette.surface}
			>
				<box flexDirection="row" gap={1}>
					<ActionChip
						label={panelOpen ? "◆ OCPT Panel" : "◇ OCPT Panel"}
						palette={palette}
						active={panelOpen}
						tone={t ? t.tone : "info"}
						onClick={() => store.togglePanel()}
					/>
				</box>
				<box flexDirection="row" gap={1}>
					{t?.canPause && (
						<ActionChip
							label={busy === "pause" ? "…" : "Pause"}
							palette={palette}
							tone="warning"
							disabled={Boolean(busy)}
							onClick={() => void store.runAction(input.sessionID, "pause")}
						/>
					)}
					{t?.canResume && (
						<ActionChip
							label={busy === "resume" ? "…" : "Resume"}
							palette={palette}
							tone="success"
							disabled={Boolean(busy)}
							onClick={() => void store.runAction(input.sessionID, "resume")}
						/>
					)}
					{!t && (
						<ActionChip
							label="Brain"
							palette={palette}
							onClick={() => store.openPanel("brain")}
						/>
					)}
				</box>
			</box>
		);
	}) as unknown as JSX.Element;
}
