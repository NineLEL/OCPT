import type { Context } from "@opencode/plugin/tui/plugin";
import type { JSX } from "@opentui/solid";
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { type Card, channel } from "./rpc.js";

function meter(done: number, total: number) {
	const filled = Math.floor((10 * done) / total);
	return "━".repeat(filled) + "┄".repeat(10 - filled);
}

export function sidebar(
	ctx: Context,
	input: { readonly sessionID: string },
): JSX.Element {
	const [card, setCard] = createSignal<Card>();
	const [collapsed, setCollapsed] = createSignal(false);
	const location = createMemo(
		() =>
			ctx.data.session.get(input.sessionID)?.location.directory ??
			ctx.location?.directory,
	);
	createEffect(() => {
		const sessionID = input.sessionID;
		const directory = location();
		const rpc = ctx.client.rpc(channel);
		let generation = 0;
		setCard(undefined);
		setCollapsed(false);
		const refresh = async () => {
			const request = ++generation;
			const next = await rpc
				.sidebar({ sessionID }, { location: { directory } })
				.catch(() => undefined);
			if (request === generation) setCard(next);
		};
		const off = rpc.events.on("changed", (e) => {
			if (
				e.data.sessionID === sessionID &&
				(!directory || e.location.directory === directory)
			)
				return refresh();
		});
		void refresh();
		onCleanup(() => {
			generation++;
			off();
		});
	});
	// tsc's JSX runtime uses accessors for reactive OpenTUI children.
	return createMemo(() => {
		const data = card();
		if (!data || (!data.task && !data.active.length)) return null;
		const t = data.task;
		const palette = ctx.theme.text;
		const accent = palette.feedback[t?.tone ?? "info"].base;
		const tokens = ctx.data.session.get(input.sessionID)?.tokens;
		const total = tokens
			? tokens.input + tokens.cache.read + tokens.cache.write
			: 0;
		const compact = collapsed();
		return (
			<box flexDirection="column" width="100%" flexShrink={0} marginBottom={1}>
				{/* biome-ignore lint/a11y/noStaticElementInteractions: OpenTUI boxes are native terminal controls, not HTML. */}
				<box
					flexDirection="row"
					justifyContent="space-between"
					onMouseDown={(e) => {
						if (e.button === 0) setCollapsed(!compact);
					}}
				>
					<text fg={palette.base}>
						<b>{compact ? "▸" : "▾"} OCPT</b>
					</text>
					<text fg={accent}>● {t?.label ?? "Specialists"}</text>
				</box>
				{!compact && t && (
					<text fg={palette.base} wrapMode="word" maxHeight={2} truncate>
						{t.objective}
					</text>
				)}
				{!compact && t && (
					<text fg={palette.muted} wrapMode="none" truncate>
						{[t.mode, `Cycle ${t.cycle}/${t.limit}`, t.phase]
							.filter(Boolean)
							.join(" · ")}
					</text>
				)}
				{!compact && t && t.steps > 0 && (
					<text fg={accent}>
						{`Steps   ${meter(t.done, t.steps)}  ${t.done}/${t.steps}`}
					</text>
				)}
				{!compact && t && (
					<text
						fg={
							t.verified === t.criteria
								? palette.feedback.success.base
								: palette.muted
						}
					>
						{`Checks  ${meter(t.verified, t.criteria)}  ${t.verified}/${t.criteria}`}
					</text>
				)}
				{!compact && !!t?.focus && (
					<text fg={t.hint ? accent : palette.base} maxHeight={2} truncate>
						{t.focus}
					</text>
				)}
				{!compact && !!t?.hint && (
					<text fg={palette.muted} maxHeight={2} truncate>
						{t.hint}
					</text>
				)}
				{!compact && data.active.length > 0 && (
					<text fg={accent} truncate wrapMode="none">
						{data.active.join(" · ")}
					</text>
				)}
				{!compact &&
					t &&
					((t.hypotheses ?? 0) > 0 ||
						(t.memories ?? 0) > 0 ||
						(t.delegations ?? 0) > 0) && (
						<text fg={palette.muted} truncate wrapMode="none">
							{[
								t.hypotheses
									? `Hyp ${t.confirmedHypotheses ?? 0}/${t.hypotheses}`
									: "",
								t.memories ? `Mem ${t.memories}` : "",
								t.delegations ? `Workers ${t.delegations}` : "",
							]
								.filter(Boolean)
								.join(" · ")}
						</text>
					)}
				{!compact && t && (t.sections > 0 || t.strategy > 0) && (
					<text fg={palette.muted} truncate wrapMode="none">
						{[
							t.sections ? `Spec · ${t.sections} parts` : "",
							t.strategy ? `Replans ${t.strategy}` : "",
						]
							.filter(Boolean)
							.join("  ")}
					</text>
				)}
				{!compact && t && (t.recent !== undefined || t.cost !== undefined) && (
					<text
						fg={t.cacheLow ? palette.feedback.warning.base : palette.muted}
						truncate
						wrapMode="none"
					>
						{[
							t.recent !== undefined
								? `${t.cacheLow ? "Low cache" : "Recent"} ${t.recent.toFixed(1)}%`
								: "",
							t.cost !== undefined ? `$${t.cost.toFixed(4)}` : "",
						]
							.filter(Boolean)
							.join(" · ")}
					</text>
				)}
				{!compact && !!t?.budget && (
					<text fg={palette.muted} maxHeight={2} truncate>
						{t.budget}
					</text>
				)}
				{!compact && (
					<text fg={palette.muted}>
						{total && tokens
							? `Cache ${((tokens.cache.read / total) * 100).toFixed(1)}% · `
							: ""}
						/ocpt status
					</text>
				)}
			</box>
		);
	}) as unknown as JSX.Element;
}
