import type { Context } from "@opencode/plugin/tui/plugin";
import type { JSX } from "@opentui/solid";
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";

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

const PANEL_TABS: readonly { id: PanelTab; label: string }[] = [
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
					) : tab === "plan" ? (
						<PlanTab
							data={data}
							palette={palette}
							busy={busy}
							width={width}
							run={run}
						/>
					) : tab === "brain" ? (
						<BrainTab data={data} palette={palette} busy={busy} run={run} />
					) : tab === "specialists" ? (
						<SpecialistsTab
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

function PlanTab(props: {
	data: Inspection;
	palette: Palette;
	busy: string | null;
	width: number;
	run: (cmd: string) => void;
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
						onClick={() => props.run("stop")}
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

			{/* Plan Milestones */}
			<box flexDirection="column" width="100%">
				<text fg={accent} wrapMode="none">
					<b>{`Plan  ${meter(t.done, t.steps, barWidth)}  ${t.done}/${t.steps}`}</b>
				</text>
				{t.plan.length ? (
					t.plan.map((step) => {
						const icon = step.done ? "✓" : step.ready ? "▶" : "○";
						const fg = step.done
							? props.palette.feedback.success.fg
							: step.ready
								? accent
								: props.palette.muted;
						const risk =
							step.risk === "high"
								? " [high]"
								: step.risk === "medium"
									? " [med]"
									: "";
						return (
							<text fg={fg} wrapMode="word">
								{`${icon} ${step.index + 1}. ${step.label}${risk}`}
							</text>
						);
					})
				) : (
					<text fg={props.palette.faint}>No milestones recorded yet.</text>
				)}
			</box>

			{/* Verification Criteria */}
			<box flexDirection="column" width="100%">
				<text
					fg={
						t.verified === t.criteria
							? props.palette.feedback.success.fg
							: props.palette.text
					}
					wrapMode="none"
				>
					<b>
						{`Checks  ${meter(t.verified, t.criteria, barWidth)}  ${t.verified}/${t.criteria}`}
					</b>
				</text>
				{t.criteriaList.map((c) => (
					<box flexDirection="column">
						<text
							fg={
								c.verified
									? props.palette.feedback.success.fg
									: props.palette.muted
							}
							wrapMode="word"
						>
							{`${c.verified ? "✓" : "○"} [${c.index}] ${c.label}`}
						</text>
						{Boolean(c.summary) && (
							<text fg={props.palette.faint} wrapMode="word">
								{`    ${c.summary}`}
							</text>
						)}
					</box>
				))}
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

			{/* Footer Meta */}
			<text fg={props.palette.faint} wrapMode="none" truncate>
				{`Task ${t.id.slice(0, 8)} · ${t.checkpointCount} checkpoints${t.lastCheckpoint ? ` · ${t.lastCheckpoint}` : ""}`}
			</text>
		</box>
	);
}

function BrainTab(props: {
	data: Inspection;
	palette: Palette;
	busy: string | null;
	run: (cmd: string) => void;
}): JSX.Element {
	const cog = props.data.cognitive;
	const brain = props.data.brain;
	const cTone = complexityTone(cog?.complexity);

	return (
		<box flexDirection="column" gap={1} width="100%">
			{/* Cognitive State */}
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
									<b>Hypotheses</b>
								</text>
								{cog.hypotheses.map((h) => {
									const pct = Math.round(h.confidence * 100);
									const hFg =
										h.status === "confirmed"
											? props.palette.feedback.success.fg
											: h.status === "rejected"
												? props.palette.feedback.error.fg
												: props.palette.text;
									return (
										<text fg={hFg} wrapMode="word">
											{`${bar(pct, 100, 6)} ${String(pct).padStart(3)}% [${h.status}] ${h.claim}`}
										</text>
									);
								})}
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

			{/* Workspace Project Brain */}
			<box flexDirection="column" width="100%">
				<text fg={props.palette.text}>
					<b>{`Project Brain  ${brain.total}/${brain.limit} memories`}</b>
				</text>
				{brain.total > 0 ? (
					<box flexDirection="column">
						<text fg={props.palette.muted} wrapMode="word">
							{Object.entries(brain.byStatus)
								.map(([k, v]) => `${k}: ${v}`)
								.join(" · ")}
						</text>
						{brain.recent.map((m) => {
							const mFg =
								m.status === "verified"
									? props.palette.feedback.success.fg
									: m.status === "stale"
										? props.palette.feedback.warning.fg
										: props.palette.text;
							return (
								<text fg={mFg} wrapMode="word">
									{`${m.status === "verified" ? "✓" : m.status === "stale" ? "▲" : "◇"} [${m.category}] ${m.title} (${Math.round(m.confidence * 100)}%)`}
								</text>
							);
						})}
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
	data: Inspection;
	palette: Palette;
	busy: string | null;
	run: (cmd: string) => void;
}): JSX.Element {
	const specs = props.data.specialists;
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

			{props.data.delegations.length > 0 && (
				<box flexDirection="column" width="100%">
					<text fg={props.palette.text}>
						<b>Delegated Workers</b>
					</text>
					{props.data.delegations.map((d) => {
						const dFg =
							d.status === "completed"
								? props.palette.feedback.success.fg
								: d.status === "failed" || d.status === "interrupted"
									? props.palette.feedback.error.fg
									: props.palette.feedback.info.fg;
						return (
							<text fg={dFg} wrapMode="word">
								{`${d.status === "running" ? "●" : d.status === "completed" ? "✓" : "○"} ${d.role} [${d.status}] ${d.goal}`}
							</text>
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
						{tm.cost !== undefined && (
							<text fg={props.palette.text}>
								{`Cost $${tm.cost.toFixed(5)} (${tm.priced}/${tm.steps} priced)`}
							</text>
						)}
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
	const items = props.data.history;
	if (!items.length) {
		return (
			<box flexDirection="column" paddingTop={1}>
				<text fg={props.palette.faint}>
					No saved objectives in this workspace.
				</text>
			</box>
		);
	}
	return (
		<box flexDirection="column" gap={1} width="100%">
			<text fg={props.palette.text}>
				<b>Recent Workspace Objectives</b>
			</text>
			{items.map((item) => {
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
			})}
		</box>
	);
}
