import type { JSX } from "@opentui/solid";
import type { Inspection } from "../../rpc.js";
import { bar, formatCount, type Palette, sparkline } from "../../tui-theme.js";
import { formatDuration } from "./format.js";

export function TelemetryTab(props: {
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
