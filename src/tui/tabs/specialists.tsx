import type { Context } from "@opencode/plugin/tui/plugin";
import type { JSX } from "@opentui/solid";
import {
	openResolveConflictDialog,
	showDelegationDetailDialog,
} from "../../dialogs.js";
import type { Inspection } from "../../rpc.js";
import type { TuiStore } from "../../tui-state.js";
import { ActionChip, type Palette } from "../../tui-theme.js";

export function SpecialistsTab(props: {
	ctx: Context;
	store: TuiStore;
	sessionID: string;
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
							<box flexDirection="row" justifyContent="space-between" gap={1}>
								<text fg={props.palette.text} wrapMode="word">
									{`▲ ${c.roles.join(" vs ")} (${c.topic}): ${c.reason}`}
								</text>
								<ActionChip
									label="[Resolve…]"
									palette={props.palette}
									tone="warning"
									disabled={Boolean(props.busy)}
									onClick={() =>
										void openResolveConflictDialog(
											props.ctx,
											props.store,
											props.sessionID,
											c.taskIds,
											c.roles,
										)
									}
								/>
							</box>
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
