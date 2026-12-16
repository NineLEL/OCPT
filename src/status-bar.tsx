import type { Context } from "@opencode/plugin/tui/plugin";
import type { JSX } from "@opentui/solid";
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { Card } from "./rpc.js";
import type { TuiStore } from "./tui-state.js";
import { ActionChip, resolvePalette, toneGlyph } from "./tui-theme.js";

export function promptFooterStatus(
	ctx: Context,
	input: { readonly sessionID?: string },
	store: TuiStore,
): JSX.Element {
	const [cardAccessor, setCardAccessor] = createSignal<() => Card | undefined>(
		() => undefined,
	);
	const location = createMemo(() =>
		input.sessionID
			? (ctx.data?.session?.get(input.sessionID)?.location?.directory ??
				ctx.location?.directory)
			: ctx.location?.directory,
	);

	createEffect(() => {
		const sid = input.sessionID;
		if (!sid) {
			setCardAccessor(() => () => undefined);
			return;
		}
		const sub = store.subscribeCard(sid, location());
		setCardAccessor(() => sub.card);
		onCleanup(() => sub.release());
	});

	return createMemo(() => {
		const data = cardAccessor()();
		if (!data || (!data.task && !data.active.length)) return null;
		const palette = resolvePalette(ctx.theme);
		const t = data.task;
		const tone =
			t?.cacheLow && t.tone === "info" ? "warning" : (t?.tone ?? "info");
		const fg = palette.feedback[tone].fg;
		const bg = palette.feedback[tone].bg;
		const glyph = toneGlyph(tone, t?.label);

		const text = t
			? t.steps > 0
				? `${glyph} OCPT ${t.done}/${t.steps} · ${t.label}`
				: `${glyph} OCPT · ${t.label}`
			: `◆ OCPT · ${data.active[0]}${data.active.length > 1 ? ` +${data.active.length - 1}` : ""}`;

		return (
			/* biome-ignore lint/a11y/noStaticElementInteractions: OpenTUI boxes are native terminal controls, not HTML. */
			<box
				backgroundColor={bg}
				onMouseDown={(e) => {
					if (e.button === 0) store.togglePanel();
				}}
			>
				<text fg={fg} wrapMode="none">
					{text}
				</text>
			</box>
		);
	}) as unknown as JSX.Element;
}

export function composerAttentionBanner(
	ctx: Context,
	input: { readonly sessionID: string },
	store: TuiStore,
): JSX.Element {
	const [cardAccessor, setCardAccessor] = createSignal<() => Card | undefined>(
		() => undefined,
	);
	const location = createMemo(
		() =>
			ctx.data?.session?.get(input.sessionID)?.location?.directory ??
			ctx.location?.directory,
	);

	createEffect(() => {
		const sub = store.subscribeCard(input.sessionID, location());
		setCardAccessor(() => sub.card);
		onCleanup(() => sub.release());
	});

	return createMemo(() => {
		const data = cardAccessor()();
		const t = data?.task;
		if (!t) return null;

		const needsAttention =
			t.tone === "warning" ||
			t.tone === "error" ||
			Boolean(t.specChanged) ||
			Boolean(t.cacheLow);
		if (!needsAttention) return null;

		const palette = resolvePalette(ctx.theme);
		const tone = t.tone === "error" ? "error" : "warning";
		const fg = palette.feedback[tone].fg;
		const bg = palette.feedback[tone].bg ?? palette.surface;
		const glyph = toneGlyph(tone, t.label);
		const busy = store.busyAction();

		let headline = "";
		if (t.tone === "error") {
			headline = `${glyph} OCPT ${t.label}: ${t.focus || t.objective}`;
		} else if (t.specChanged) {
			headline = `${glyph} OCPT Spec changed — review and amend before continuing`;
		} else if (t.tone === "warning") {
			headline = `${glyph} OCPT ${t.label}: ${t.hint || t.focus || t.objective}`;
		} else if (t.cacheLow) {
			headline = `▲ OCPT Low cache reuse (${t.recent?.toFixed(1) ?? "0.0"}%)`;
		}

		return (
			<box
				flexDirection="row"
				justifyContent="space-between"
				width="100%"
				flexShrink={0}
				border={["left"]}
				borderStyle="heavy"
				borderColor={fg}
				backgroundColor={bg}
				paddingLeft={1}
				paddingRight={1}
			>
				<text fg={fg} wrapMode="none" truncate>
					{headline}
				</text>
				<box flexDirection="row" gap={1} flexShrink={0}>
					{t.canResume && (
						<ActionChip
							label={busy === "resume" ? "…" : "[Resume]"}
							palette={palette}
							tone="success"
							disabled={Boolean(busy)}
							onClick={() => void store.runAction(input.sessionID, "resume")}
						/>
					)}
					{typeof ctx.ui?.panel?.open === "function" && (
						<ActionChip
							label="[Inspect]"
							palette={palette}
							tone={tone}
							onClick={() =>
								store.openPanel(
									t.cacheLow && t.tone === "info" ? "telemetry" : "plan",
								)
							}
						/>
					)}
				</box>
			</box>
		);
	}) as unknown as JSX.Element;
}
