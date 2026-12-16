import type { Context } from "@opencode/plugin/tui/plugin";
import type { JSX } from "@opentui/solid";
import {
	openAmendDialog,
	openAttestDialog,
	showMilestoneDetailDialog,
} from "../../dialogs.js";
import type { Inspection } from "../../rpc.js";
import type { TuiStore } from "../../tui-state.js";
import { ActionChip, meter, type Palette } from "../../tui-theme.js";
import { formatTime } from "./format.js";

export function PlanTab(props: {
	ctx: Context;
	store: TuiStore;
	sessionID: string;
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
				{Boolean(
					t.specKind && (t.specKind === "file" || t.specKind === "issue"),
				) && (
					<ActionChip
						label="[Spec Check]"
						palette={props.palette}
						tone={t.specChanged ? "warning" : undefined}
						disabled={Boolean(props.busy)}
						onClick={() => props.run("spec check")}
					/>
				)}
				{t.specChanged && (
					<ActionChip
						label="[Amend…]"
						palette={props.palette}
						tone="warning"
						disabled={Boolean(props.busy)}
						onClick={() =>
							void openAmendDialog(props.ctx, props.store, props.sessionID)
						}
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
							<box flexDirection="row" justifyContent="space-between" gap={1}>
								<text fg={fg} wrapMode="word">
									{`${icon} [${c.index}] ${c.label}${c.receiptCheck ? ` (${c.receiptCheck})` : ""}${isStale ? " [STALE]" : ""}`}
								</text>
								{!c.verified && t.canStop && (
									<ActionChip
										label="[Attest…]"
										palette={props.palette}
										tone={isStale ? "warning" : "info"}
										disabled={Boolean(props.busy)}
										onClick={() =>
											void openAttestDialog(
												props.ctx,
												props.store,
												props.sessionID,
												c.index,
												c.label,
											)
										}
									/>
								)}
							</box>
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
