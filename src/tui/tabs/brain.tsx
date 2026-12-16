import type { Context } from "@opencode/plugin/tui/plugin";
import type { JSX } from "@opentui/solid";
import {
	confirmAndRun,
	openAddMemoryDialog,
	showDecisionDetailDialog,
	showHypothesisDetailDialog,
	showMemoryDetailDialog,
} from "../../dialogs.js";
import type { Inspection, MemoryView } from "../../rpc.js";
import type { TuiStore } from "../../tui-state.js";
import {
	ActionChip,
	bar,
	complexityTone,
	type Palette,
} from "../../tui-theme.js";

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

const BRAIN_STATUSES = [
	"all",
	"verified",
	"provisional",
	"disputed",
	"stale",
	"rejected",
] as const;

export function BrainTab(props: {
	ctx: Context;
	store: TuiStore;
	sessionID: string;
	data: Inspection;
	palette: Palette;
	busy: string | null;
	run: (cmd: string) => void;
	category: string;
	setCategory: (c: string) => void;
	statusFilter: string;
	setStatusFilter: (s: string) => void;
	query: string;
	setQuery: (q: string) => void;
	remoteMemories: MemoryView[] | undefined;
}): JSX.Element {
	const cog = props.data.cognitive;
	const brain = props.data.brain;
	const cTone = complexityTone(cog?.complexity);

	const qLower = props.query.toLowerCase().trim();
	const sourceMemories = props.remoteMemories ?? brain.recent;
	const filteredMemories = props.remoteMemories
		? sourceMemories
		: sourceMemories.filter((m) => {
				if (props.category !== "all" && m.category !== props.category)
					return false;
				if (props.statusFilter !== "all" && m.status !== props.statusFilter)
					return false;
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
			description:
				"Search all workspace memories by keyword, file path, or tag.",
			placeholder: "e.g. auth, sqlite, retry",
			value: props.query,
		});
		if (val !== undefined) props.setQuery(val.trim());
	};

	const cycleStatus = () => {
		const idx = BRAIN_STATUSES.indexOf(
			props.statusFilter as (typeof BRAIN_STATUSES)[number],
		);
		const next = BRAIN_STATUSES[(idx + 1) % BRAIN_STATUSES.length] ?? "all";
		props.setStatusFilter(next);
	};

	const confirmPruneApply = () => {
		void confirmAndRun(props.ctx, props.store, props.sessionID, {
			title: "Apply Project Brain Prune?",
			message: `Remove ${brain.pruneCount} stale, rejected, duplicate, or low-value memor${brain.pruneCount === 1 ? "y" : "ies"}? Disputed memories are preserved for manual review.`,
			command: "memory prune --apply",
			confirmLabel: "Prune Safe Candidates",
		});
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
				<box flexDirection="row" justifyContent="space-between" flexWrap="wrap">
					<text fg={props.palette.text}>
						<b>{`Project Brain  ${brain.total}/${brain.limit} memories`}</b>
					</text>
					<box flexDirection="row" gap={1} flexWrap="wrap">
						<ActionChip
							label="[+ Add]"
							palette={props.palette}
							tone="success"
							disabled={Boolean(props.busy)}
							onClick={() =>
								void openAddMemoryDialog(
									props.ctx,
									props.store,
									props.sessionID,
								)
							}
						/>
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
								props.statusFilter === "all"
									? "[Status:all]"
									: `[Status:${props.statusFilter}]`
							}
							palette={props.palette}
							tone={
								props.statusFilter === "disputed" ||
								props.statusFilter === "stale"
									? "warning"
									: props.statusFilter === "verified"
										? "success"
										: props.statusFilter === "rejected"
											? "error"
											: undefined
							}
							onClick={() => cycleStatus()}
						/>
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
						{brain.pruneCount > 0 && (
							<ActionChip
								label="[Clean]"
								palette={props.palette}
								tone="error"
								disabled={Boolean(props.busy)}
								onClick={() => confirmPruneApply()}
							/>
						)}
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
												sourceMemories,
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
