import type { Context } from "@opencode/plugin/tui/plugin";
import type { TuiStore } from "./tui-state.js";
import { ActionChip, Divider, resolvePalette } from "./tui-theme.js";

export function showNoticeDialog(
	ctx: Context,
	store: TuiStore,
	opts: {
		title: string;
		message: string;
		error?: boolean;
		sessionID?: string;
	},
): void {
	const dialog = ctx.ui?.dialog;
	if (!dialog) return;
	if (!dialog.show) {
		void dialog.alert?.({ title: opts.title, message: opts.message });
		return;
	}
	const palette = resolvePalette(ctx.theme);
	const tone = opts.error ? "warning" : "info";
	const accent = palette.feedback[tone].fg;
	const lines = opts.message.split("\n");

	dialog.set?.({
		size: lines.length > 14 ? "large" : "medium",
		centered: true,
	});
	dialog.show(() => (
		<box
			flexDirection="column"
			width="100%"
			paddingLeft={1}
			paddingRight={1}
			gap={1}
		>
			<box flexDirection="row" justifyContent="space-between">
				<text fg={accent}>
					<b>{`${opts.error ? "▲" : "◆"} ${opts.title}`}</b>
				</text>
				<ActionChip
					label="[Esc]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
			<Divider palette={palette} width={56} />
			<scrollbox maxHeight={20} width="100%">
				<box flexDirection="column" width="100%">
					{lines.map((raw) => {
						const trimmed = raw.trim();
						if (!trimmed) return <text> </text>;
						const isChecked = trimmed.startsWith("✓");
						const isActive = trimmed.startsWith("●");
						const isPending = trimmed.startsWith("○");
						const isCmd = trimmed.startsWith("/ocpt");
						const isSection =
							!raw.startsWith(" ") &&
							!trimmed.includes("·") &&
							!trimmed.includes(":") &&
							trimmed.length < 36;
						const fg = isChecked
							? palette.feedback.success.fg
							: isActive || isCmd
								? palette.feedback.info.fg
								: isPending
									? palette.muted
									: isSection
										? palette.text
										: palette.text;
						return (
							<text fg={fg} wrapMode="word">
								{isSection ? <b>{raw}</b> : raw}
							</text>
						);
					})}
				</box>
			</scrollbox>
			<Divider palette={palette} width={56} />
			<box flexDirection="row" justifyContent="space-between">
				<box flexDirection="row" gap={1}>
					{typeof ctx.ui?.panel?.open === "function" && (
						<ActionChip
							label="[Open Mission Control]"
							palette={palette}
							tone="info"
							onClick={() => {
								dialog.clear();
								store.openPanel("plan");
							}}
						/>
					)}
				</box>
				<ActionChip
					label="[Close]"
					palette={palette}
					onClick={() => dialog.clear()}
				/>
			</box>
		</box>
	));
}

export async function openStartDialog(
	ctx: Context,
	store: TuiStore,
	sessionID: string,
): Promise<void> {
	if (!ctx.ui?.dialog?.prompt) return;
	const objective = await ctx.ui.dialog.prompt({
		title: "OCPT · Start Objective",
		description:
			"Describe the goal, or pass @SPEC.md / @issue://owner/repo/42.",
		placeholder: "e.g. Refactor auth middleware and add integration tests",
	});
	const trimmed = objective?.trim();
	if (!trimmed) return;
	await store.runAction(sessionID, `start ${trimmed}`);
}

export async function openModeDialog(
	ctx: Context,
	store: TuiStore,
	sessionID: string,
): Promise<void> {
	if (!ctx.ui?.dialog?.select) return;
	const selected = await ctx.ui.dialog.select({
		title: "OCPT · Execution Mode",
		placeholder: "Choose persistence and verification depth…",
		options: [
			{
				title: "Deep",
				value: "deep",
				description: "Focused work (up to 4 cycles), thorough reasoning",
				category: "Modes",
			},
			{
				title: "Balanced",
				value: "balanced",
				description: "Default multi-cycle execution (up to 6 cycles)",
				category: "Modes",
			},
			{
				title: "Maximum",
				value: "maximum",
				description: "Extended persistence (up to 12 cycles + scheduled wake)",
				category: "Modes",
			},
		],
	});
	if (selected) {
		await store.runAction(sessionID, `mode ${selected}`);
	}
}

export async function openSpecialistsDialog(
	ctx: Context,
	store: TuiStore,
	sessionID: string,
): Promise<void> {
	if (!ctx.ui?.dialog?.select) return;
	const sub = store.subscribeInspect(sessionID, store.directoryFor(sessionID));
	await sub.refresh();
	const data = sub.inspection();
	sub.release();

	const items = data?.specialists.items ?? [
		{ name: "ArchGuard", state: "ready" as const, uses: ["graph", "inspect"] },
		{
			name: "ReviewPilot",
			state: "ready" as const,
			uses: ["shell", "inspect"],
		},
		{ name: "TestMind", state: "ready" as const, uses: ["search", "shell"] },
		{ name: "DevFlow", state: "ready" as const, uses: ["shell", "parallel"] },
		{
			name: "SupplyGuard",
			state: "ready" as const,
			uses: ["read", "shell"],
		},
		{ name: "AgentScope", state: "ready" as const, uses: [] },
	];

	const chosen = await ctx.ui.dialog.select({
		title: "OCPT · Specialists",
		placeholder: "Select a specialist to toggle…",
		options: [
			{
				title: `Auto Intent Routing (${data?.specialists.auto ? "ON" : "OFF"})`,
				value: data?.specialists.auto ? "auto off" : "auto on",
				description: "Automatically enable specialists when prompts match",
				category: "Routing",
			},
			...items.map((item) => ({
				title: `${item.state === "active" ? "●" : item.state === "disabled" ? "✕" : "○"} ${item.name}`,
				value:
					item.state === "active"
						? `disable ${item.name}`
						: `enable ${item.name}`,
				description: `${item.state.toUpperCase()}${item.uses.length ? ` · ${item.uses.join(", ")}` : " · telemetry"}`,
				category: "Specialists",
			})),
		],
	});
	if (chosen) {
		await store.runAction(sessionID, chosen);
	}
}

export async function openQuickMenu(
	ctx: Context,
	store: TuiStore,
	sessionID: string,
): Promise<void> {
	if (!ctx.ui?.dialog?.select) return;
	const sub = store.subscribeCard(sessionID, store.directoryFor(sessionID));
	await sub.refresh();
	const card = sub.card();
	sub.release();
	const t = card?.task;

	const options: Array<{
		title: string;
		value: string;
		description: string;
		category: string;
	}> = [
		{
			title: "Open Mission Control Panel",
			value: "panel:plan",
			description: "Full interactive Plan, Brain, Specialists & Telemetry view",
			category: "Views",
		},
		{
			title: "Open Project Brain & Cognitive View",
			value: "panel:brain",
			description: "Inspect hypotheses, complexity, and persistent memories",
			category: "Views",
		},
		{
			title: "Open AgentScope Telemetry",
			value: "panel:telemetry",
			description: "Cache sparkline, token breakdown, and tool latency",
			category: "Views",
		},
	];

	if (!t || (!t.canPause && !t.canResume)) {
		options.push({
			title: "Start New Objective…",
			value: "dialog:start",
			description: "Begin a persistent OCPT objective in this session",
			category: "Objective",
		});
	}
	if (t?.canPause) {
		options.push({
			title: "Pause Objective",
			value: "cmd:pause",
			description: "Save a checkpoint and pause automatic continuation",
			category: "Objective",
		});
	}
	if (t?.canResume) {
		options.push({
			title: "Resume Objective",
			value: "cmd:resume",
			description: "Continue the paused or interrupted objective",
			category: "Objective",
		});
	}
	if (t?.canVerify) {
		options.push({
			title: "Verify Criteria",
			value: "cmd:verify",
			description: "Check remaining acceptance criteria with proof receipts",
			category: "Objective",
		});
	}
	if (t?.canStop) {
		options.push({
			title: "Switch Execution Mode…",
			value: "dialog:mode",
			description: `Current mode: ${t.mode}`,
			category: "Objective",
		});
		options.push({
			title: "Stop & Cancel Objective",
			value: "cmd:stop",
			description: "Cancel current task and archive it in history",
			category: "Objective",
		});
	}

	options.push({
		title: "Manage Specialists…",
		value: "dialog:specialists",
		description: card?.active.length
			? `Active: ${card.active.join(", ")}`
			: "Enable or disable ArchGuard, TestMind, ReviewPilot, and more",
		category: "Tools",
	});

	const choice = await ctx.ui.dialog.select({
		title: "OCPT · Quick Actions",
		placeholder: "Choose an OCPT action…",
		options,
	});
	if (!choice) return;
	if (choice === "panel:plan") store.openPanel("plan");
	else if (choice === "panel:brain") store.openPanel("brain");
	else if (choice === "panel:telemetry") store.openPanel("telemetry");
	else if (choice === "dialog:start")
		await openStartDialog(ctx, store, sessionID);
	else if (choice === "dialog:mode")
		await openModeDialog(ctx, store, sessionID);
	else if (choice === "dialog:specialists")
		await openSpecialistsDialog(ctx, store, sessionID);
	else if (choice.startsWith("cmd:")) {
		await store.runAction(sessionID, choice.slice(4));
	}
}
