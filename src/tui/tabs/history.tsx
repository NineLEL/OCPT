import type { Context } from "@opencode/plugin/tui/plugin";
import type { JSX } from "@opentui/solid";
import { showNoticeDialog } from "../../dialogs.js";
import type { Inspection } from "../../rpc.js";
import type { TuiStore } from "../../tui-state.js";
import { ActionChip, type Palette, toneGlyph } from "../../tui-theme.js";
import { formatTime } from "./format.js";

export function HistoryTab(props: {
	ctx: Context;
	store: TuiStore;
	sessionID: string;
	data: Inspection;
	palette: Palette;
	busy: string | null;
	run: (cmd: string) => void;
}): JSX.Element {
	const events = props.data.task?.events ?? [];
	const items = props.data.history;

	const inspectHistoryTask = async (taskId: string) => {
		const res = await props.store.inspectTask(props.sessionID, taskId);
		if (res?.found && res.report) {
			showNoticeDialog(props.ctx, props.store, {
				title: `OCPT · ${res.title}`,
				message: res.report,
				sessionID: props.sessionID,
			});
			return;
		}
		const fallback = await props.store.runAction(
			props.sessionID,
			`export ${taskId}`,
			{ silent: true },
		);
		if (fallback?.text) {
			showNoticeDialog(props.ctx, props.store, {
				title: "OCPT · Task Report",
				message: fallback.text,
				error: !fallback.ok,
				sessionID: props.sessionID,
			});
		}
	};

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

			<box flexDirection="row" justifyContent="space-between">
				<text fg={props.palette.text}>
					<b>Recent Workspace Objectives</b>
				</text>
				{items.length > 3 && (
					<ActionChip
						label="[Archive Old]"
						palette={props.palette}
						disabled={Boolean(props.busy)}
						onClick={() => props.run("history archive 30")}
					/>
				)}
			</box>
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
							<box flexDirection="row" justifyContent="space-between" gap={1}>
								<text fg={fg} wrapMode="none">
									{`${glyph} ${item.label} · ${item.mode}${item.currentSession ? " · this session" : ""}`}
								</text>
								<box flexDirection="row" gap={1}>
									<ActionChip
										label="[Report]"
										palette={props.palette}
										tone="info"
										disabled={Boolean(props.busy)}
										onClick={() => void inspectHistoryTask(item.id)}
									/>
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
