import type { Context } from "@opencode/plugin/tui/plugin";
import type { RGBA } from "@opentui/core";
import type { JSX } from "@opentui/solid";
import { createSignal } from "solid-js";

export type Tone = "success" | "warning" | "info" | "error";
export type Color = string | RGBA;

export interface Palette {
	text: Color;
	muted: Color;
	faint: Color;
	accent: Color;
	border: Color;
	surface?: Color;
	surfaceHigh?: Color;
	surfaceMax?: Color;
	hoverBg?: Color;
	selectedBg?: Color;
	selectedFg: Color;
	feedback: Record<
		Tone,
		{
			fg: Color;
			muted: Color;
			bg?: Color;
		}
	>;
}

export function resolvePalette(theme: Context["theme"] | undefined): Palette {
	const text = theme?.text;
	const bg = theme?.background;
	const base = text?.base ?? "#ffffff";
	const muted = text?.muted ?? "#aaaaaa";
	const faint = text?.faint ?? muted;
	const info = text?.feedback?.info?.base ?? "#38bdf8";
	const success = text?.feedback?.success?.base ?? "#22c55e";
	const warning = text?.feedback?.warning?.base ?? "#f59e0b";
	const error = text?.feedback?.error?.base ?? "#ef4444";

	return {
		text: base,
		muted,
		faint,
		accent: text?.action?.primary?.base ?? info,
		border: theme?.border?.base ?? faint,
		surface: bg?.raised?.base,
		surfaceHigh: bg?.raised?.high ?? bg?.raised?.base,
		surfaceMax: bg?.raised?.max ?? bg?.raised?.high ?? bg?.raised?.base,
		hoverBg: bg?.action?.secondary?.hovered ?? bg?.raised?.high,
		selectedBg: bg?.action?.primary?.base ?? bg?.raised?.high,
		selectedFg: text?.action?.primary?.base ?? base,
		feedback: {
			info: {
				fg: info,
				muted: text?.feedback?.info?.muted ?? info,
				bg: bg?.feedback?.info?.base,
			},
			success: {
				fg: success,
				muted: text?.feedback?.success?.muted ?? success,
				bg: bg?.feedback?.success?.base,
			},
			warning: {
				fg: warning,
				muted: text?.feedback?.warning?.muted ?? warning,
				bg: bg?.feedback?.warning?.base,
			},
			error: {
				fg: error,
				muted: text?.feedback?.error?.muted ?? error,
				bg: bg?.feedback?.error?.base,
			},
		},
	};
}

export function meter(done: number, total: number, width = 10): string {
	if (total <= 0) return "┄".repeat(width);
	const clamped = Math.max(0, Math.min(done, total));
	const filled = Math.round((width * clamped) / total);
	return "━".repeat(filled) + "┄".repeat(width - filled);
}

export function bar(value: number, max: number, width = 10): string {
	if (max <= 0 || value <= 0) return "░".repeat(width);
	const clamped = Math.max(0, Math.min(value, max));
	const filled = Math.max(1, Math.round((width * clamped) / max));
	return (
		"█".repeat(Math.min(width, filled)) +
		"░".repeat(Math.max(0, width - filled))
	);
}

const SPARK_GLYPHS = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"] as const;

export function sparkline(
	values: ReadonlyArray<number | null> | undefined,
): string {
	if (!values?.length) return "";
	return values
		.map((v) => {
			if (v === null || !Number.isFinite(v)) return "·";
			const idx = Math.max(
				0,
				Math.min(
					SPARK_GLYPHS.length - 1,
					Math.floor((v / 100) * (SPARK_GLYPHS.length - 1)),
				),
			);
			return SPARK_GLYPHS[idx] ?? "▁";
		})
		.join("");
}

export function toneGlyph(tone: Tone, label?: string): string {
	if (label === "Paused") return "◐";
	if (label === "Adapting") return "◆";
	if (label === "Interrupted") return "▲";
	switch (tone) {
		case "success":
			return "✓";
		case "warning":
			return "▲";
		case "error":
			return "✕";
		default:
			return "●";
	}
}

export function formatCount(value: number): string {
	if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
	if (value >= 10_000) return `${(value / 1_000).toFixed(1)}k`;
	return value.toLocaleString("en-US");
}

export function complexityTone(level?: string): Tone {
	switch (level) {
		case "critical":
			return "error";
		case "complex":
			return "warning";
		case "moderate":
			return "info";
		default:
			return "success";
	}
}

export function ActionChip(props: {
	label: string;
	palette: Palette;
	tone?: Tone;
	active?: boolean;
	disabled?: boolean;
	onClick?: () => void;
}): JSX.Element {
	const [hovered, setHovered] = createSignal(false);
	const fg = () => {
		if (props.disabled) return props.palette.faint;
		if (props.active)
			return props.tone
				? props.palette.feedback[props.tone].fg
				: props.palette.text;
		if (props.tone) return props.palette.feedback[props.tone].fg;
		return hovered() ? props.palette.text : props.palette.muted;
	};
	const bg = () => {
		if (props.disabled) return undefined;
		if (props.active) {
			return props.tone
				? (props.palette.feedback[props.tone].bg ?? props.palette.surfaceHigh)
				: props.palette.surfaceHigh;
		}
		if (hovered()) return props.palette.hoverBg;
		return undefined;
	};
	return (
		/* biome-ignore lint/a11y/noStaticElementInteractions: OpenTUI boxes are native terminal controls, not HTML. */
		/* biome-ignore lint/a11y/useKeyWithMouseEvents: OpenTUI boxes use terminal mouse events, not HTML focus. */
		<box
			backgroundColor={bg()}
			onMouseOver={() => {
				if (!props.disabled) setHovered(true);
			}}
			onMouseOut={() => setHovered(false)}
			onMouseDown={(e) => {
				if (!props.disabled && e.button === 0) props.onClick?.();
			}}
		>
			<text fg={fg()} wrapMode="none">
				{props.active ? <b>{props.label}</b> : props.label}
			</text>
		</box>
	);
}

export function Divider(props: {
	palette: Palette;
	width?: number;
}): JSX.Element {
	return (
		<text fg={props.palette.border} wrapMode="none" truncate>
			{"─".repeat(props.width ?? 64)}
		</text>
	);
}
