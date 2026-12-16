import type { Context } from "@opencode/plugin/tui/plugin";
import type { JSX } from "@opentui/solid";
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { confirmAndRun, showShortcutsDialog } from "./dialogs.js";
import type { Inspection, MemoryView } from "./rpc.js";
import { BrainTab } from "./tui/tabs/brain.js";
import { HistoryTab } from "./tui/tabs/history.js";
import { OverviewTab } from "./tui/tabs/overview.js";
import { PlanTab } from "./tui/tabs/plan.js";
import { SpecialistsTab } from "./tui/tabs/specialists.js";
import { TelemetryTab } from "./tui/tabs/telemetry.js";
import type { PanelTab, TuiStore } from "./tui-state.js";
import { ActionChip, Divider, resolvePalette, toneGlyph } from "./tui-theme.js";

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
	const [brainStatus, setBrainStatus] = createSignal<string>("all");
	const [brainQuery, setBrainQuery] = createSignal<string>("");
	const [remoteMemories, setRemoteMemories] = createSignal<
		MemoryView[] | undefined
	>(undefined);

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

	// Server-backed Project Brain search across all 256 memories when any filter is active.
	let searchSeq = 0;
	createEffect(() => {
		if (input.name !== "ocpt" || store.panelTab() !== "brain") return;
		const q = brainQuery();
		const cat = brainCategory();
		const st = brainStatus();
		// Re-run search when underlying brain total changes as well
		const _total = inspectAccessor()()?.brain.total;
		void _total;
		if (!q && cat === "all" && st === "all") {
			setRemoteMemories(undefined);
			return;
		}
		const seq = ++searchSeq;
		void store
			.searchBrain(input.sessionID, {
				query: q,
				category: cat === "all" ? undefined : cat,
				status: st === "all" ? undefined : st,
				limit: 48,
			})
			.then((res) => {
				if (seq === searchSeq) {
					setRemoteMemories(res?.results);
				}
			});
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
							label="[?]"
							palette={palette}
							onClick={() => showShortcutsDialog(ctx)}
						/>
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
					{PANEL_TABS.map((item, idx) => (
						<ActionChip
							label={`${idx + 1}:${item.label}`}
							palette={palette}
							active={tab === item.id}
							onClick={() => store.setPanelTab(item.id)}
						/>
					))}
				</box>

				<Divider palette={palette} width={width} />

				{/* Body */}
				<scrollbox flexGrow={1} width="100%">
					{!data ? (
						<box paddingTop={1}>
							<text fg={palette.muted}>Loading OCPT workspace state…</text>
						</box>
					) : tab === "overview" ? (
						<OverviewTab
							ctx={ctx}
							store={store}
							sessionID={input.sessionID}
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
							store={store}
							sessionID={input.sessionID}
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
							statusFilter={brainStatus()}
							setStatusFilter={setBrainStatus}
							query={brainQuery()}
							setQuery={setBrainQuery}
							remoteMemories={remoteMemories()}
						/>
					) : tab === "specialists" ? (
						<SpecialistsTab
							ctx={ctx}
							store={store}
							sessionID={input.sessionID}
							data={data}
							palette={palette}
							busy={busy}
							run={run}
						/>
					) : tab === "telemetry" ? (
						<TelemetryTab data={data} palette={palette} width={width} />
					) : (
						<HistoryTab
							ctx={ctx}
							store={store}
							sessionID={input.sessionID}
							data={data}
							palette={palette}
							busy={busy}
							run={run}
						/>
					)}
				</scrollbox>
			</box>
		);
	}) as unknown as JSX.Element;
}
