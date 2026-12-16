import type { Context } from "@opencode/plugin/tui/plugin";
import type { JSX } from "@opentui/solid";
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import {
	confirmAndRun,
	showDecisionDetailDialog,
	showDelegationDetailDialog,
	showHypothesisDetailDialog,
	showMemoryDetailDialog,
	showMilestoneDetailDialog,
} from "./dialogs.js";
import type { Inspection } from "./rpc.js";
import type { PanelTab, TuiStore } from "./tui-state.js";
import {
	ActionChip,
	bar,
	complexityTone,
	Divider,
	formatCount,
	meter,
	type Palette,
	resolvePalette,
	sparkline,
	toneGlyph,
} from "./tui-theme.js";

export interface PanelInput {
	readonly name: string;
	readonly sessionID: string;
	readonly width: number;
	readonly presentation: "panel" | "fullscreen";
	readonly focused: boolean;
	readonly focus: () => void;
	readonly close: () => void;
	readonly toggleFullscreen: () => void;
}

const PANEL_TABS: readonly { id: PanelTab; label: string }[] = [
	{ id: "overview", label: "Overview" },
	{ id: "plan", label: "Plan" },
	{ id: "brain", label: "Brain" },
	{ id: "specialists", label: "Specialists" },
	{ id: "telemetry", label: "Telemetry" },
	{ id: "history", label: "History" },
];

const COGNITIVE_PHASES = [
	"understanding",
	"investigating",
	"hypothesizing",
	"deciding",
	"executing",
	"challenging",
	"verifying",
	"consolidating",
] as const;

const BRAIN_CATEGORIES = [
	"all",
	"decision",
	"architecture",
	"known_issue",
	"lesson",
	"constraint",
	"testing",
] as const;

function formatDuration(ms?: number): string {
	if (ms === undefined || !Number.isFinite(ms)) return "Unavailable";
	const secs = Math.floor(ms / 1000);
	if (secs < 60) return `${secs}s`;
	const mins = Math.floor(secs / 60);
	if (mins < 60) return `${mins}m ${secs % 60}s`;
	return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function formatTime(at: number): string {
	const d = new Date(at);
	return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

export function sessionPanel(
	ctx: Context,
	input: PanelInput,
	store: TuiStore,
): JSX.Element {
	const [inspectAccessor, setInspectAccessor] = createSignal<
		() => Inspection | undefined
	>(() => undefined);
	const [refreshFn, setRefreshFn] = createSignal<() => Promise<void>>(
		async () => {},
	);
	const [brainCategory, setBrainCategory] = createSignal<string>("all");
	const [brainQuery, setBrainQuery] = createSignal<string>("");

	const location = createMemo(
		() =>
			ctx.data?.session?.get(input.sessionID)?.location?.directory ??
			ctx.location?.directory,
	);

	createEffect(() => {
		if (input.name !== "ocpt") {
			setInspectAccessor(() => () => undefined);
			return;
		}
		const sub = store.subscribeInspect(input.sessionID, location());
		setInspectAccessor(() => sub.inspection);
		setRefreshFn(() => sub.refresh);
		onCleanup(() => sub.release());
	});

	return createMemo(() => {
		if (input.name !== "ocpt") return null;
		const palette = resolvePalette(ctx.theme);
		const data = inspectAccessor()();
		const tab = store.panelTab();
		const t = data?.task;
		const tone = t?.tone ?? "info";
		const accent = palette.feedback[tone].fg;
		const glyph = toneGlyph(tone, t?.label);
		const busy = store.busyAction();
		const width = Math.max(24, (input.width || 48) - 4);
		const run = (cmd: string) => void store.runAction(input.sessionID, cmd);
		const confirmStop = () =>
			void confirmAndRun(ctx, store, input.sessionID, {
				title: "Cancel Active Objective?",
				message:
					"Stop and cancel the current OCPT objective? Checkpoints will remain in history.",
				command: "stop",
				confirmLabel: "Cancel Task",
			});

		return (
			<box
				flexDirection="column"
				width="100%"
				height="100%"
				backgroundColor={palette.surface}
				paddingLeft={1}
				paddingRight={1}
			>
				{/* Header Bar */}
				<box
					flexDirection="row"
					justifyContent="space-between"
					width="100%"
					flexShrink={0}
				>
					<box flexDirection="row" gap={1}>
						<text fg={palette.text} wrapMode="none">
							<b>◆ OCPT Mission Control</b>
						</text>
						<box backgroundColor={palette.feedback[tone].bg}>
							<text fg={accent} wrapMode="none">
								{`${glyph} ${t?.label ?? "Idle"}`}
							</text>
						</box>
					</box>
					<box flexDirection="row" gap={1}>
						<ActionChip
							label={input.presentation === "fullscreen" ? "[Split]" : "[Full]"}
							palette={palette}
							onClick={() => input.toggleFullscreen()}
						/>
						<ActionChip
							label="[↻]"
							palette={palette}
							onClick={() => void refreshFn()()}
						/>
						<ActionChip
							label="[✕]"
							palette={palette}
							tone="error"
							onClick={() => input.close()}
						/>
					</box>
				</box>

				{/* Tab Navigation */}
				<box
					flexDirection="row"
					gap={1}
					width="100%"
					flexShrink={0}
					marginTop={0}
				>
					{PANEL_TABS.map((item) => {
						let suffix = "";
						if (item.id === "plan" && t && t.steps > 0) {
							suffix = ` ${t.done}/${t.steps}`;
						} else if (item.id === "brain" && data?.brain.total) {
							suffix = ` ${data.brain.total}`;
						} else if (item.id === "specialists" && data) {
							const activeCount = data.specialists.items.filter(
								(s) => s.state === "active",
							).length;
							if (activeCount > 0) suffix = ` ${activeCount}`;
						}
						return (
							<ActionChip
								label={`${item.label}${suffix}`}
								palette={palette}
								active={tab === item.id}
								tone={tab === item.id ? tone : undefined}
								onClick={() => store.setPanelTab(item.id)}
							/>
						);
					})}
				</box>

				<Divider palette={palette} width={width} />

				{/* Body */}
				<scrollbox flexGrow={1} width="100%">
					{!data ? (
						<text fg={palette.muted}>Loading OCPT session state…</text>
					) : tab === "overview" ? (
						<OverviewTab
							data={data}
							palette={palette}
							busy={busy}
							width={width}
							run={run}
							confirmStop={confirmStop}
							onSwitchTab={(next) => store.setPanelTab(next)}
						/>
					) : tab === "plan" ? (
						<PlanTab
							ctx={ctx}
							data={data}
							palette={palette}
							busy={busy}
							width={width}
							run={run}
							confirmStop={confirmStop}
						/>
					) : tab === "brain" ? (
						<BrainTab
							ctx={ctx}
							store={store}
							sessionID={input.sessionID}
							data={data}
							palette={palette}
							busy={busy}
							run={run}
							category={brainCategory()}
							setCategory={setBrainCategory}
							query={brainQuery()}
							setQuery={setBrainQuery}
						/>
					) : tab === "specialists" ? (
						<SpecialistsTab
							ctx={ctx}
							data={data}
							palette={palette}
							busy={busy}
							run={run}
						/>
					) : tab === "telemetry" ? (
						<TelemetryTab data={data} palette={palette} width={width} />
					) : (
						<HistoryTab data={data} palette={palette} busy={busy} run={run} />
					)}
				</scrollbox>
			</box>
		);
	}) as unknown as JSX.Element;
}

function OverviewTab(props: {
	data: Inspection;
	palette: Palette;
	busy: string | null;
	width: number;
	run: (cmd: string) => void;
	confirmStop: () => void;
	onSwitchTab: (tab: PanelTab) => void;
}): JSX.Element {
	const t = props.data.task;
	const cog = props.data.cognitive;
	if (!t) {
		return (
			<box flexDirection="column" gap={1} paddingTop={1}>
				<text fg={props.palette.text}>
					<b>No active objective in this session</b>
				</text>
				<text fg={props.palette.muted} wrapMode="word">
					Start persistent work with /ocpt start &lt;objective&gt;, import a
					spec with /ocpt start @SPEC.md, or open the Command Palette.
				</text>
				{props.data.brain.total > 0 && (
					<ActionChip
						label={`[Explore Project Brain (${props.data.brain.total} memories)]`}
						palette={props.palette}
						tone="info"
						onClick={() => props.onSwitchTab("brain")}
					/>
				)}
			</box>
		);
	}
	const accent = props.palette.feedback[t.tone].fg;
	const barWidth = Math.max(10, Math.min(20, props.width - 20));
	const pct = t.steps > 0 ? Math.round((t.done / t.steps) * 100) : 0;
	const activeSpecCount = props.data.specialists.items.filter(
		(s) => s.state === "active",
	).length;
	const unresolvedConflicts = props.data.conflicts.filter((c) => !c.resolved);

	return (
		<box flexDirection="column" gap={1} width="100%">
			<box
				flexDirection="column"
				border={["left"]}
				borderStyle="heavy"
				borderColor={accent}
				backgroundColor={props.palette.surfaceHigh}
				paddingLeft={1}
				paddingRight={1}
			>
				<text fg={props.palette.text} wrapMode="word">
					<b>{t.objective}</b>
				</text>
				<text fg={props.palette.muted} wrapMode="none" truncate>
					{[
						t.mode,
						`Cycle ${t.cycle}/${t.limit}`,
						cog ? `Phase: ${cog.phase}` : t.phase,
						cog ? `Complexity: ${cog.complexity}` : "",
					]
						.filter(Boolean)
						.join(" · ")}
				</text>
				<text fg={accent} wrapMode="none">
					{`Progress  ${meter(t.done, Math.max(1, t.steps), barWidth)}  ${t.steps > 0 ? `${pct}% (${t.done}/${t.steps})` : "No plan"}`}
				</text>
				<text
					fg={
						t.staleCriteria > 0
							? props.palette.feedback.warning.fg
							: t.verified === t.criteria
								? props.palette.feedback.success.fg
								: props.palette.muted
					}
					wrapMode="none"
				>
					{`Checks    ${meter(t.verified, t.criteria, barWidth)}  ${t.verified}/${t.criteria}${t.staleCriteria > 0 ? ` (${t.staleCriteria} stale)` : ""}`}
				</text>
			</box>

			{/* Next Action */}
			{Boolean(t.nextAction) && (
				<box flexDirection="column">
					<text fg={props.palette.text}>
						<b>Next Action</b>
					</text>
					<text fg={accent} wrapMode="word">
						{`▶ ${t.nextAction}`}
					</text>
				</box>
			)}

			{/* Quick Controls */}
			<box flexDirection="row" gap={1} flexWrap="wrap">
				{t.canPause && (
					<ActionChip
						label={props.busy === "pause" ? "[Pausing…]" : "[Pause]"}
						palette={props.palette}
						tone="warning"
						disabled={Boolean(props.busy)}
						onClick={() => props.run("pause")}
					/>
				)}
				{t.canResume && (
					<ActionChip
						label={props.busy === "resume" ? "[Resuming…]" : "[Resume]"}
						palette={props.palette}
						tone="success"
						disabled={Boolean(props.busy)}
						onClick={() => props.run("resume")}
					/>
				)}
				{t.canVerify && (
					<ActionChip
						label={props.busy === "verify" ? "[Verifying…]" : "[Verify]"}
						palette={props.palette}
						tone="info"
						disabled={Boolean(props.busy)}
						onClick={() => props.run("verify")}
					/>
				)}
				{t.canStop && (
					<ActionChip
						label="[Stop]"
						palette={props.palette}
						tone="error"
						disabled={Boolean(props.busy)}
						onClick={() => props.confirmStop()}
					/>
				)}
			</box>

			{/* Cognitive & Specialists Snapshot */}
			<box flexDirection="row" gap={2} flexWrap="wrap">
				<ActionChip
					label={`Brain: ${cog ? `${cog.hypotheses.length} hyp · ${cog.openQuestions.length} ? · ${cog.risks.length} risk` : "off"} · ${props.data.brain.total} mem`}
					palette={props.palette}
					onClick={() => props.onSwitchTab("brain")}
				/>
				<ActionChip
					label={`Specialists: ${activeSpecCount} active · ${props.data.delegations.length} workers${unresolvedConflicts.length ? ` · ${unresolvedConflicts.length} conflict` : ""}`}
					palette={props.palette}
					tone={unresolvedConflicts.length ? "warning" : undefined}
					onClick={() => props.onSwitchTab("specialists")}
				/>
			</box>

			{/* Diagnostics & Blockers */}
			{props.data.diagnostics.length > 0 && (
				<box flexDirection="column">
					<text fg={props.palette.feedback.warning.fg}>
						<b>Active Diagnostics</b>
					</text>
					{props.data.diagnostics.slice(0, 3).map((d) => (
						<text
							fg={
								d.severity === "warning"
									? props.palette.feedback.warning.fg
									: props.palette.muted
							}
							wrapMode="word"
						>
							{`${d.severity === "warning" ? "▲" : "·"} ${d.message} → ${d.recommendation}`}
						</text>
					))}
				</box>
			)}

			{t.blockers.length > 0 && (
				<box
					flexDirection="column"
					border={["left"]}
					borderStyle="single"
					borderColor={props.palette.feedback.error.fg}
					paddingLeft={1}
				>
					<text fg={props.palette.feedback.error.fg}>
						<b>Blockers</b>
					</text>
					{t.blockers.map((b) => (
						<text fg={props.palette.text} wrapMode="word">
							{`▲ ${b}`}
						</text>
					))}
				</box>
			)}
		</box>
	);
}

function PlanTab(props: {
	ctx: Context;
	data: Inspection;
	palette: Palette;
	busy: string | null;
	width: number;
	run: (cmd: string) => void;
	confirmStop: () => void;
}): JSX.Element {
	const t = props.data.task;
	if (!t) {
		return (
			<box flexDirection="column" gap={1} paddingTop={1}>
				<text fg={props.palette.text}>
					<b>No active objective in this session</b>
				</text>
				<text fg={props.palette.muted} wrapMode="word">
					Start persistent work with /ocpt start &lt;objective&gt;, import a
					specification with /ocpt start @SPEC.md, or use the Command Palette.
				</text>
			</box>
		);
	}
	const accent = props.palette.feedback[t.tone].fg;
	const barWidth = Math.max(10, Math.min(20, props.width - 18));

	return (
		<box flexDirection="column" gap={1} width="100%">
			{/* Objective Summary */}
			<box
				flexDirection="column"
				border={["left"]}
				borderStyle="heavy"
				borderColor={accent}
				backgroundColor={props.palette.surfaceHigh}
				paddingLeft={1}
				paddingRight={1}
			>
				<text fg={props.palette.text} wrapMode="word">
					<b>{t.objective}</b>
				</text>
				{Boolean(t.description && t.description !== t.objective) && (
					<text fg={props.palette.muted} wrapMode="word">
						{t.description}
					</text>
				)}
				<text fg={props.palette.muted} wrapMode="none" truncate>
					{[
						t.mode,
						`Cycle ${t.cycle}/${t.limit}`,
						t.phase,
						t.specKind ? `Spec:${t.specKind} (${t.specSections})` : "",
						t.strategyChanges ? `Replans ${t.strategyChanges}` : "",
					]
						.filter(Boolean)
						.join(" · ")}
				</text>
				{Boolean(t.focus) && (
					<text fg={accent} wrapMode="word">
						{`▶ ${t.focus}`}
					</text>
				)}
				{Boolean(t.hint) && (
					<text fg={props.palette.muted} wrapMode="word">
						{`↳ ${t.hint}`}
					</text>
				)}
			</box>

			{/* Quick Controls */}
			<box flexDirection="row" gap={1} flexWrap="wrap">
				{t.canPause && (
					<ActionChip
						label={props.busy === "pause" ? "[Pausing…]" : "[Pause]"}
						palette={props.palette}
						tone="warning"
						disabled={Boolean(props.busy)}
						onClick={() => props.run("pause")}
					/>
				)}
				{t.canResume && (
					<ActionChip
						label={props.busy === "resume" ? "[Resuming…]" : "[Resume]"}
						palette={props.palette}
						tone="success"
						disabled={Boolean(props.busy)}
						onClick={() => props.run("resume")}
					/>
				)}
				{t.canVerify && (
					<ActionChip
						label={props.busy === "verify" ? "[Verifying…]" : "[Verify]"}
						palette={props.palette}
						tone="info"
						disabled={Boolean(props.busy)}
						onClick={() => props.run("verify")}
					/>
				)}
				{t.canStop && (
					<ActionChip
						label={props.busy === "stop" ? "[Stopping…]" : "[Stop]"}
						palette={props.palette}
						tone="error"
						disabled={Boolean(props.busy)}
						onClick={() => props.confirmStop()}
					/>
				)}
				{(["deep", "balanced", "maximum"] as const).map((m) => (
					<ActionChip
						label={m}
						palette={props.palette}
						active={t.mode.toLowerCase() === m}
						disabled={Boolean(props.busy) || !t.canStop}
						onClick={() => props.run(`mode ${m}`)}
					/>
				))}
			</box>

			{/* Plan Milestones (click to inspect!) */}
			<box flexDirection="column" width="100%">
				<text fg={accent} wrapMode="none">
					<b>{`Plan  ${meter(t.done, t.steps, barWidth)}  ${t.done}/${t.steps}`}</b>
				</text>
				{t.plan.length ? (
					t.plan.map((step) => {
						const icon = step.done ? "✓" : step.ready ? "▶" : "○";
						const risk =
							step.risk === "high"
								? " [high]"
								: step.risk === "medium"
									? " [med]"
									: "";
						const deps =
							step.depends.length > 0
								? ` (after ${step.depends.map((d) => `#${d + 1}`).join(",")})`
								: "";
						return (
							<ActionChip
								label={`${icon} ${step.index + 1}. ${step.label}${risk}${deps}`}
								palette={props.palette}
								tone={step.done ? "success" : step.ready ? t.tone : undefined}
								onClick={() =>
									showMilestoneDetailDialog(props.ctx, step, t.plan)
								}
							/>
						);
					})
				) : (
					<text fg={props.palette.faint}>No milestones recorded yet.</text>
				)}
			</box>

			{/* Plan Revision History */}
			{t.planHistory.length > 0 && (
				<box flexDirection="column" width="100%">
					<text fg={props.palette.muted}>
						<b>Plan Revisions</b>
					</text>
					{t.planHistory.slice(-4).map((rev) => (
						<text fg={props.palette.faint} wrapMode="word">
							{`· ${formatTime(rev.at)} (${rev.steps} steps): ${rev.reason}`}
						</text>
					))}
				</box>
			)}

			{/* Verification Criteria */}
			<box flexDirection="column" width="100%">
				<text
					fg={
						t.staleCriteria > 0
							? props.palette.feedback.warning.fg
							: t.verified === t.criteria
								? props.palette.feedback.success.fg
								: props.palette.text
					}
					wrapMode="none"
				>
					<b>
						{`Checks  ${meter(t.verified, t.criteria, barWidth)}  ${t.verified}/${t.criteria}${t.staleCriteria > 0 ? ` · ${t.staleCriteria} stale` : ""}`}
					</b>
				</text>
				{t.criteriaList.map((c) => {
					const isStale = c.status === "stale";
					const icon = c.verified ? "✓" : isStale ? "▲" : "○";
					const fg = c.verified
						? props.palette.feedback.success.fg
						: isStale
							? props.palette.feedback.warning.fg
							: props.palette.muted;
					return (
						<box flexDirection="column">
							<text fg={fg} wrapMode="word">
								{`${icon} [${c.index}] ${c.label}${c.receiptCheck ? ` (${c.receiptCheck})` : ""}${isStale ? " [STALE]" : ""}`}
							</text>
							{Boolean(c.staleReason) && (
								<text fg={props.palette.feedback.warning.fg} wrapMode="word">
									{`    ▲ ${c.staleReason}`}
								</text>
							)}
							{Boolean(c.summary) && (
								<text fg={props.palette.faint} wrapMode="word">
									{`    ${c.summary}`}
								</text>
							)}
						</box>
					);
				})}
			</box>

			{/* Blockers */}
			{t.blockers.length > 0 && (
				<box
					flexDirection="column"
					border={["left"]}
					borderStyle="single"
					borderColor={props.palette.feedback.error.fg}
					paddingLeft={1}
				>
					<text fg={props.palette.feedback.error.fg}>
						<b>Blockers</b>
					</text>
					{t.blockers.map((b) => (
						<text fg={props.palette.text} wrapMode="word">
							{`▲ ${b}`}
						</text>
					))}
				</box>
			)}

			{/* Decisions & Discoveries */}
			{t.decisions.length > 0 && (
				<box flexDirection="column">
					<text fg={props.palette.text}>
						<b>Key Decisions</b>
					</text>
					{t.decisions.map((d) => (
						<text fg={props.palette.muted} wrapMode="word">
							{`◆ ${d}`}
						</text>
					))}
				</box>
			)}

			{t.discoveries.length > 0 && (
				<box flexDirection="column">
					<text fg={props.palette.text}>
						<b>Discoveries</b>
					</text>
					{t.discoveries.map((d) => (
						<text fg={props.palette.muted} wrapMode="word">
							{`· ${d}`}
						</text>
					))}
				</box>
			)}

			<text fg={props.palette.faint} wrapMode="none" truncate>
				{`Task ${t.id.slice(0, 8)} · ${t.checkpointCount} checkpoints${t.lastCheckpoint ? ` · ${t.lastCheckpoint}` : ""}`}
			</text>
		</box>
	);
}

function BrainTab(props: {
	ctx: Context;
	store: TuiStore;
	sessionID: string;
	data: Inspection;
	palette: Palette;
	busy: string | null;
	run: (cmd: string) => void;
	category: string;
	setCategory: (c: string) => void;
	query: string;
	setQuery: (q: string) => void;
}): JSX.Element {
	const cog = props.data.cognitive;
	const brain = props.data.brain;
	const cTone = complexityTone(cog?.complexity);

	const qLower = props.query.toLowerCase().trim();
	const filteredMemories = brain.recent.filter((m) => {
		if (props.category !== "all" && m.category !== props.category) return false;
		if (!qLower) return true;
		return (
			m.title.toLowerCase().includes(qLower) ||
			m.content.toLowerCase().includes(qLower) ||
			m.tags.some((tg) => tg.toLowerCase().includes(qLower)) ||
			m.files.some((f) => f.toLowerCase().includes(qLower))
		);
	});

	const promptSearch = async () => {
		if (!props.ctx.ui?.dialog?.prompt) return;
		const val = await props.ctx.ui.dialog.prompt({
			title: "Search Project Brain",
			description: "Filter workspace memories by keyword, file path, or tag.",
			placeholder: "e.g. auth, sqlite, retry",
			value: props.query,
		});
		if (val !== undefined) props.setQuery(val.trim());
	};

	return (
		<box flexDirection="column" gap={1} width="100%">
			{/* Cognitive Working Memory */}
			<box flexDirection="column" width="100%">
				<box flexDirection="row" justifyContent="space-between">
					<text fg={props.palette.text}>
						<b>Cognitive Working Memory</b>
					</text>
					{props.data.task && (
						<box flexDirection="row" gap={1}>
							{(["auto", "on", "off"] as const).map((tm) => (
								<ActionChip
									label={`think:${tm}`}
									palette={props.palette}
									active={cog?.thinkingMode === tm}
									disabled={Boolean(props.busy) || !props.data.task?.canStop}
									onClick={() => props.run(`think ${tm}`)}
								/>
							))}
						</box>
					)}
				</box>

				{cog ? (
					<box flexDirection="column" gap={0}>
						<box flexDirection="row" gap={1} flexWrap="wrap">
							{COGNITIVE_PHASES.map((ph) => {
								const active = cog.phase === ph;
								return (
									<text
										fg={
											active
												? props.palette.feedback.info.fg
												: props.palette.faint
										}
										wrapMode="none"
									>
										{active ? <b>{`●${ph}`}</b> : ph}
									</text>
								);
							})}
						</box>
						<text fg={props.palette.feedback[cTone].fg} wrapMode="word">
							{`Complexity: ${cog.complexity} — ${cog.reason}`}
						</text>
						<text fg={props.palette.text} wrapMode="word">
							{`Next: ${cog.nextAction}`}
						</text>
						{cog.hypotheses.length > 0 && (
							<box flexDirection="column" marginTop={1}>
								<text fg={props.palette.text}>
									<b>Hypotheses (click to inspect)</b>
								</text>
								{cog.hypotheses.map((h) => {
									const pct = Math.round(h.confidence * 100);
									const hTone =
										h.status === "confirmed"
											? "success"
											: h.status === "rejected"
												? "error"
												: h.status === "challenged"
													? "warning"
													: undefined;
									return (
										<ActionChip
											label={`${bar(pct, 100, 6)} ${String(pct).padStart(3)}% [${h.status}] ${h.claim}`}
											palette={props.palette}
											tone={hTone}
											onClick={() => showHypothesisDetailDialog(props.ctx, h)}
										/>
									);
								})}
							</box>
						)}
						{cog.decisions.length > 0 && (
							<box flexDirection="column" marginTop={1}>
								<text fg={props.palette.text}>
									<b>Structured Decisions (click to inspect)</b>
								</text>
								{cog.decisions.map((d) => (
									<ActionChip
										label={`${d.status === "superseded" ? "✕" : "◆"} ${d.id} [${d.status}] ${d.choice}`}
										palette={props.palette}
										tone={d.status === "active" ? "info" : "warning"}
										onClick={() => showDecisionDetailDialog(props.ctx, d)}
									/>
								))}
							</box>
						)}
						{cog.openQuestions.length > 0 && (
							<box flexDirection="column" marginTop={1}>
								<text fg={props.palette.feedback.warning.fg}>
									<b>Open Questions</b>
								</text>
								{cog.openQuestions.map((q) => (
									<text fg={props.palette.muted} wrapMode="word">
										{`? ${q}`}
									</text>
								))}
							</box>
						)}
						{cog.risks.length > 0 && (
							<box flexDirection="column" marginTop={1}>
								<text fg={props.palette.feedback.error.fg}>
									<b>Risks</b>
								</text>
								{cog.risks.map((rk) => (
									<text fg={props.palette.muted} wrapMode="word">
										{`▲ ${rk}`}
									</text>
								))}
							</box>
						)}
					</box>
				) : (
					<text fg={props.palette.faint}>
						No active cognitive working memory for this session.
					</text>
				)}
			</box>

			{/* Workspace Project Brain Explorer */}
			<box flexDirection="column" width="100%">
				<box flexDirection="row" justifyContent="space-between">
					<text fg={props.palette.text}>
						<b>{`Project Brain  ${brain.total}/${brain.limit} memories`}</b>
					</text>
					<box flexDirection="row" gap={1}>
						<ActionChip
							label={props.query ? `[Filter: ${props.query}]` : "[Search…]"}
							palette={props.palette}
							tone={props.query ? "info" : undefined}
							onClick={() => void promptSearch()}
						/>
						{Boolean(props.query) && (
							<ActionChip
								label="[Clear]"
								palette={props.palette}
								onClick={() => props.setQuery("")}
							/>
						)}
						<ActionChip
							label={
								brain.pruneCount > 0
									? `[Prune (${brain.pruneCount})]`
									: "[Prune]"
							}
							palette={props.palette}
							tone={brain.pruneCount > 0 ? "warning" : undefined}
							disabled={Boolean(props.busy)}
							onClick={() => props.run("memory prune")}
						/>
					</box>
				</box>

				{/* Category Filter Strip */}
				<box flexDirection="row" gap={1} flexWrap="wrap">
					{BRAIN_CATEGORIES.map((cat) => (
						<ActionChip
							label={cat === "all" ? "All" : cat}
							palette={props.palette}
							active={props.category === cat}
							onClick={() => props.setCategory(cat)}
						/>
					))}
				</box>

				{brain.total > 0 ? (
					<box flexDirection="column">
						<text fg={props.palette.muted} wrapMode="word">
							{Object.entries(brain.byStatus)
								.map(([k, v]) => `${k}: ${v}`)
								.join(" · ")}
						</text>
						{filteredMemories.length > 0 ? (
							filteredMemories.map((m) => {
								const mTone =
									m.status === "verified"
										? "success"
										: m.status === "stale" || m.status === "disputed"
											? "warning"
											: m.status === "rejected"
												? "error"
												: undefined;
								const glyph =
									m.outcome === "rejected"
										? "✕"
										: m.status === "verified"
											? "✓"
											: m.status === "stale" || m.status === "disputed"
												? "▲"
												: "◇";
								const flag =
									m.status === "disputed"
										? " [DISPUTED]"
										: m.status === "stale"
											? " [STALE]"
											: m.outcome === "rejected"
												? " [REJECTED APPROACH]"
												: "";
								return (
									<ActionChip
										label={`${glyph} [${m.category}] ${m.title} (${Math.round(m.confidence * 100)}%)${flag}`}
										palette={props.palette}
										tone={mTone}
										onClick={() =>
											showMemoryDetailDialog(
												props.ctx,
												props.store,
												props.sessionID,
												m,
												brain.recent,
											)
										}
									/>
								);
							})
						) : (
							<text fg={props.palette.faint}>
								No memories match the active filter.
							</text>
						)}
					</box>
				) : (
					<text fg={props.palette.faint}>
						Project Brain is empty. Verified lessons and decisions persist here
						across sessions.
					</text>
				)}
			</box>
		</box>
	);
}

function SpecialistsTab(props: {
	ctx: Context;
	data: Inspection;
	palette: Palette;
	busy: string | null;
	run: (cmd: string) => void;
}): JSX.Element {
	const specs = props.data.specialists;
	const unresolvedConflicts = props.data.conflicts.filter((c) => !c.resolved);

	return (
		<box flexDirection="column" gap={1} width="100%">
			<box flexDirection="row" justifyContent="space-between">
				<text fg={props.palette.text}>
					<b>On-Demand Specialists</b>
				</text>
				<ActionChip
					label={specs.auto ? "[Auto: ON]" : "[Auto: OFF]"}
					palette={props.palette}
					tone={specs.auto ? "success" : "warning"}
					disabled={Boolean(props.busy)}
					onClick={() => props.run(specs.auto ? "auto off" : "auto on")}
				/>
			</box>

			<box flexDirection="column" width="100%">
				{specs.items.map((item) => {
					const active = item.state === "active";
					const disabled = item.state === "disabled";
					const fg = active
						? props.palette.feedback.success.fg
						: disabled
							? props.palette.faint
							: props.palette.text;
					const icon = active ? "●" : disabled ? "✕" : "○";
					return (
						<box
							flexDirection="row"
							justifyContent="space-between"
							width="100%"
						>
							<text fg={fg} wrapMode="none" truncate>
								{`${icon} ${item.name.padEnd(13)} ${item.uses.length ? item.uses.join(", ") : "telemetry"}`}
							</text>
							<ActionChip
								label={active ? "[Disable]" : "[Enable]"}
								palette={props.palette}
								tone={active ? "warning" : "info"}
								disabled={Boolean(props.busy)}
								onClick={() =>
									props.run(
										active ? `disable ${item.name}` : `enable ${item.name}`,
									)
								}
							/>
						</box>
					);
				})}
			</box>

			{/* Unresolved Specialist Conflicts */}
			{unresolvedConflicts.length > 0 && (
				<box
					flexDirection="column"
					border={["left"]}
					borderStyle="heavy"
					borderColor={props.palette.feedback.warning.fg}
					paddingLeft={1}
				>
					<text fg={props.palette.feedback.warning.fg}>
						<b>{`Unresolved Conflicts (${unresolvedConflicts.length})`}</b>
					</text>
					{unresolvedConflicts.map((c) => (
						<box flexDirection="column">
							<text fg={props.palette.text} wrapMode="word">
								{`▲ ${c.roles.join(" vs ")} (${c.topic}): ${c.reason}`}
							</text>
							{c.evidenceA.length > 0 && (
								<text fg={props.palette.faint} wrapMode="word">
									{`  ${c.roles[0]}: ${c.evidenceA.join("; ")}`}
								</text>
							)}
							{c.evidenceB.length > 0 && (
								<text fg={props.palette.faint} wrapMode="word">
									{`  ${c.roles[1]}: ${c.evidenceB.join("; ")}`}
								</text>
							)}
						</box>
					))}
				</box>
			)}

			{props.data.delegations.length > 0 && (
				<box flexDirection="column" width="100%">
					<text fg={props.palette.text}>
						<b>Delegated Workers (click to inspect)</b>
					</text>
					{props.data.delegations.map((d) => {
						const dTone =
							d.status === "completed"
								? "success"
								: d.status === "failed" || d.status === "interrupted"
									? "error"
									: "info";
						const eq = d.evidenceQuality ? ` · ev:${d.evidenceQuality}` : "";
						return (
							<ActionChip
								label={`${d.status === "running" ? "●" : d.status === "completed" ? "✓" : "○"} ${d.role} [${d.status}${eq}] ${d.summary ?? d.goal}`}
								palette={props.palette}
								tone={dTone}
								onClick={() => showDelegationDetailDialog(props.ctx, d)}
							/>
						);
					})}
				</box>
			)}

			{specs.recent.length > 0 && (
				<box flexDirection="column">
					<text fg={props.palette.muted}>
						<b>Recent Routing Activity</b>
					</text>
					{specs.recent.map((r) => (
						<text fg={props.palette.faint} wrapMode="none" truncate>
							{`· ${r.name} · ${r.reason}`}
						</text>
					))}
				</box>
			)}
		</box>
	);
}

function TelemetryTab(props: {
	data: Inspection;
	palette: Palette;
	width: number;
}): JSX.Element {
	const tm = props.data.telemetry;
	const spark = sparkline(tm.sparkline);
	const maxToolMs = Math.max(1, ...tm.topTools.map((t) => t.ms));
	const barW = Math.max(8, Math.min(16, props.width - 24));

	return (
		<box flexDirection="column" gap={1} width="100%">
			<box flexDirection="column">
				<text fg={props.palette.text}>
					<b>AgentScope · Objective Telemetry</b>
				</text>
				{tm.steps > 0 ? (
					<box flexDirection="column">
						<text
							fg={
								tm.cacheLow
									? props.palette.feedback.warning.fg
									: props.palette.feedback.success.fg
							}
							wrapMode="none"
							truncate
						>
							{tm.rolling !== undefined
								? `${tm.cacheLow ? "▲ Low cache" : "● Rolling cache"} ${tm.rolling.toFixed(1)}%  ${spark}`
								: "Cache rate unavailable"}
						</text>
						<text fg={props.palette.muted} wrapMode="word">
							{`${tm.steps} steps · In ${formatCount(tm.input)} · Out ${formatCount(tm.output)}`}
						</text>
						<text fg={props.palette.muted} wrapMode="word">
							{`Cache read ${formatCount(tm.read)} · Cache write ${formatCount(tm.write)}`}
						</text>
						<text fg={props.palette.text}>
							{tm.cost !== undefined
								? `Cost $${tm.cost.toFixed(5)} (${tm.priced}/${tm.steps} priced)`
								: "Cost: Unavailable (provider pricing not reported)"}
						</text>
						{Boolean(tm.budget) && (
							<text fg={props.palette.feedback.info.fg}>
								{`Budget: ${tm.budget}`}
							</text>
						)}
					</box>
				) : (
					<text fg={props.palette.faint}>No objective model steps yet.</text>
				)}
			</box>

			<box flexDirection="column">
				<text fg={props.palette.text}>
					<b>Execution & Verification Counters</b>
				</text>
				<text fg={props.palette.muted} wrapMode="word">
					{`Continuations ${tm.continuations} · Delegations ${tm.delegationCount} · Duration ${formatDuration(tm.durationMs)}`}
				</text>
				<text fg={props.palette.muted} wrapMode="word">
					{`Verified checks ${tm.verifiedCount} · Stale checks ${tm.staleCount}`}
				</text>
			</box>

			<box flexDirection="column">
				<text fg={props.palette.text}>
					<b>Session Tool Health</b>
				</text>
				<text fg={props.palette.muted} wrapMode="word">
					{`${tm.sessionCalls} calls · ${tm.failures} errors · ${tm.loops} loops`}
				</text>
				<text fg={props.palette.muted} wrapMode="word">
					{`${tm.repeatedReads} repeated reads · ${tm.repeatedSearches} repeated searches`}
				</text>
				{tm.topTools.length > 0 && (
					<box flexDirection="column" marginTop={1}>
						<text fg={props.palette.muted}>
							<b>Top Tool Latency</b>
						</text>
						{tm.topTools.map((tool) => (
							<text fg={props.palette.text} wrapMode="none" truncate>
								{`${tool.name.slice(0, 14).padEnd(14)} ${bar(tool.ms, maxToolMs, barW)} ${tool.ms}ms`}
							</text>
						))}
					</box>
				)}
			</box>
		</box>
	);
}

function HistoryTab(props: {
	data: Inspection;
	palette: Palette;
	busy: string | null;
	run: (cmd: string) => void;
}): JSX.Element {
	const events = props.data.task?.events ?? [];
	const items = props.data.history;

	return (
		<box flexDirection="column" gap={1} width="100%">
			{events.length > 0 && (
				<box flexDirection="column" width="100%">
					<text fg={props.palette.text}>
						<b>Session Event Timeline</b>
					</text>
					{events.slice(0, 14).map((ev) => {
						const fg =
							ev.kind.includes("failed") ||
							ev.kind.includes("rejected") ||
							ev.kind.includes("blocked")
								? props.palette.feedback.error.fg
								: ev.kind.includes("stale") ||
										ev.kind.includes("paused") ||
										ev.kind.includes("adapt")
									? props.palette.feedback.warning.fg
									: ev.kind.includes("passed") ||
											ev.kind.includes("completed") ||
											ev.kind.includes("done")
										? props.palette.feedback.success.fg
										: props.palette.muted;
						return (
							<text fg={fg} wrapMode="word">
								{`${formatTime(ev.at)}  [${ev.kind}] ${ev.detail}`}
							</text>
						);
					})}
				</box>
			)}

			<text fg={props.palette.text}>
				<b>Recent Workspace Objectives</b>
			</text>
			{items.length ? (
				items.map((item) => {
					const fg = props.palette.feedback[item.tone].fg;
					const glyph = toneGlyph(item.tone, item.label);
					return (
						<box
							flexDirection="column"
							border={["left"]}
							borderStyle="single"
							borderColor={fg}
							paddingLeft={1}
						>
							<box flexDirection="row" justifyContent="space-between">
								<text fg={fg} wrapMode="none">
									{`${glyph} ${item.label} · ${item.mode}${item.currentSession ? " · this session" : ""}`}
								</text>
								{item.resumable && (
									<ActionChip
										label="[Resume]"
										palette={props.palette}
										tone="success"
										disabled={Boolean(props.busy)}
										onClick={() => props.run(`resume ${item.id}`)}
									/>
								)}
							</box>
							<text fg={props.palette.text} wrapMode="word">
								{item.objective}
							</text>
							<text fg={props.palette.faint} wrapMode="none">
								{`${item.id.slice(0, 8)} · Steps ${item.done}/${item.steps} · Checks ${item.verified}/${item.criteria}`}
							</text>
						</box>
					);
				})
			) : (
				<text fg={props.palette.faint}>
					No saved objectives in this workspace.
				</text>
			)}
		</box>
	);
}
