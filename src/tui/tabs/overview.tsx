import type { Context } from "@opencode/plugin/tui/plugin";
import type { JSX } from "@opentui/solid";
import { showNoticeDialog } from "../../dialogs.js";
import type { Inspection } from "../../rpc.js";
import type { PanelTab, TuiStore } from "../../tui-state.js";
import { ActionChip, meter, type Palette } from "../../tui-theme.js";

export function OverviewTab(props: {
	ctx: Context;
	store: TuiStore;
	sessionID: string;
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

	const exportReport = async () => {
		const res = await props.store.runAction(props.sessionID, "export", {
			silent: true,
		});
		if (res?.text) {
			showNoticeDialog(props.ctx, props.store, {
				title: "OCPT · Task Handoff Report",
				message: res.text,
				error: !res.ok,
				sessionID: props.sessionID,
			});
		}
	};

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
				<ActionChip
					label="[Export]"
					palette={props.palette}
					tone="info"
					disabled={Boolean(props.busy)}
					onClick={() => void exportReport()}
				/>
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
