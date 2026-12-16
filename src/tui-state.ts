import type { Context } from "@opencode/plugin/tui/plugin";
import { createSignal } from "solid-js";
import {
	type ActionResult,
	type BrainSearchResult,
	type Card,
	channel,
	type Inspection,
	type InspectTaskResult,
} from "./rpc.js";

export type SidebarTab = "overview" | "plan" | "brain" | "tools";
export type PanelTab =
	| "overview"
	| "plan"
	| "brain"
	| "specialists"
	| "telemetry"
	| "history";

type SessionEntry = {
	sessionID: string;
	directory?: string;
	refs: number;
	cardGen: number;
	inspectGen: number;
	card: () => Card | undefined;
	setCard: (v: Card | undefined) => void;
	inspection: () => Inspection | undefined;
	setInspection: (v: Inspection | undefined) => void;
	inspectActive: number;
};

type RpcClient = {
	sidebar?: (
		input: { sessionID: string },
		options?: { location?: { directory?: string } },
	) => Promise<Card>;
	inspect?: (
		input: { sessionID: string },
		options?: { location?: { directory?: string } },
	) => Promise<Inspection>;
	action?: (
		input: { sessionID: string; command: string },
		options?: { location?: { directory?: string } },
	) => Promise<ActionResult>;
	brainSearch?: (
		input: {
			sessionID: string;
			query: string;
			category?: string;
			status?: string;
			limit?: number;
		},
		options?: { location?: { directory?: string } },
	) => Promise<BrainSearchResult>;
	inspectTask?: (
		input: { sessionID: string; taskId: string },
		options?: { location?: { directory?: string } },
	) => Promise<InspectTaskResult>;
	events?: {
		on: (
			name: "changed" | "notice",
			handler: (event: {
				data: Record<string, unknown>;
				location?: { directory?: string };
			}) => void,
		) => () => void;
	};
};

export interface TuiStore {
	readonly ctx: Context;
	readonly panelTab: () => PanelTab;
	readonly setPanelTab: (tab: PanelTab) => void;
	readonly sidebarTab: () => SidebarTab;
	readonly setSidebarTab: (tab: SidebarTab) => void;
	readonly busyAction: () => string | null;
	subscribeCard(
		sessionID: string,
		directory?: string,
	): {
		card: () => Card | undefined;
		refresh: () => Promise<void>;
		release: () => void;
	};
	subscribeInspect(
		sessionID: string,
		directory?: string,
	): {
		inspection: () => Inspection | undefined;
		refresh: () => Promise<void>;
		release: () => void;
	};
	directoryFor(sessionID: string): string | undefined;
	openPanel(tab?: PanelTab): boolean;
	togglePanel(tab?: PanelTab): boolean;
	runAction(
		sessionID: string,
		command: string,
		options?: { silent?: boolean },
	): Promise<ActionResult | undefined>;
	searchBrain(
		sessionID: string,
		params: {
			query: string;
			category?: string;
			status?: string;
			limit?: number;
		},
	): Promise<BrainSearchResult | undefined>;
	inspectTask(
		sessionID: string,
		taskId: string,
	): Promise<InspectTaskResult | undefined>;
	dispose(): void;
}

export function createTuiStore(ctx: Context): TuiStore {
	const entries = new Map<string, SessionEntry>();
	const [panelTabSignal, setPanelTabSignal] = createSignal<PanelTab>("plan");
	const [sidebarTabSignal, setSidebarTabSignal] =
		createSignal<SidebarTab>("overview");
	const [busyAction, setBusyAction] = createSignal<string | null>(null);

	let persisted:
		| readonly [
				{ sidebarTab: SidebarTab; panelTab: PanelTab },
				(
					mutate: (draft: {
						sidebarTab: SidebarTab;
						panelTab: PanelTab;
					}) => void,
				) => Promise<void>,
		  ]
		| undefined;
	try {
		if (ctx.storage?.store) {
			persisted = ctx.storage.store("ocpt.ui.prefs", {
				initial: {
					sidebarTab: "overview" as SidebarTab,
					panelTab: "plan" as PanelTab,
				},
			});
		}
	} catch {
		persisted = undefined;
	}

	const panelTab = (): PanelTab => persisted?.[0].panelTab ?? panelTabSignal();
	const setPanelTab = (tab: PanelTab) => {
		setPanelTabSignal(tab);
		if (persisted) {
			void persisted[1]((draft) => {
				draft.panelTab = tab;
			}).catch(() => {});
		}
	};

	const sidebarTab = (): SidebarTab =>
		persisted?.[0].sidebarTab ?? sidebarTabSignal();
	const setSidebarTab = (tab: SidebarTab) => {
		setSidebarTabSignal(tab);
		if (persisted) {
			void persisted[1]((draft) => {
				draft.sidebarTab = tab;
			}).catch(() => {});
		}
	};

	let offChanged: (() => void) | undefined;
	let disposed = false;

	const getRpc = (): RpcClient =>
		ctx.client.rpc(channel) as unknown as RpcClient;

	const keyOf = (sessionID: string, directory?: string) =>
		`${directory ?? ""}::${sessionID}`;

	const ensureListener = () => {
		if (offChanged || disposed) return;
		const rpc = getRpc();
		if (!rpc.events?.on) return;
		offChanged = rpc.events.on("changed", (event) => {
			const sid = String(event.data?.sessionID ?? "");
			const dir = event.location?.directory;
			const pending: Promise<void>[] = [];
			for (const entry of entries.values()) {
				if (entry.sessionID !== sid) continue;
				if (entry.directory && dir && entry.directory !== dir) continue;
				pending.push(refreshCard(entry));
				if (entry.inspectActive > 0) pending.push(refreshInspect(entry));
			}
			return pending.length ? Promise.all(pending).then(() => {}) : undefined;
		});
	};

	const maybeReleaseListener = () => {
		if (entries.size === 0 && offChanged) {
			offChanged();
			offChanged = undefined;
		}
	};

	const refreshCard = async (entry: SessionEntry) => {
		const rpc = getRpc();
		if (!rpc.sidebar) return;
		const request = ++entry.cardGen;
		const next = await rpc
			.sidebar(
				{ sessionID: entry.sessionID },
				{ location: { directory: entry.directory } },
			)
			.catch(() => undefined);
		if (request === entry.cardGen && !disposed) {
			entry.setCard(next);
		}
	};

	const refreshInspect = async (entry: SessionEntry) => {
		const rpc = getRpc();
		if (!rpc.inspect) return;
		const request = ++entry.inspectGen;
		const next = await rpc
			.inspect(
				{ sessionID: entry.sessionID },
				{ location: { directory: entry.directory } },
			)
			.catch(() => undefined);
		if (request === entry.inspectGen && !disposed) {
			entry.setInspection(next);
		}
	};

	const acquire = (sessionID: string, directory?: string): SessionEntry => {
		const key = keyOf(sessionID, directory);
		let entry = entries.get(key);
		if (!entry) {
			const [card, setCard] = createSignal<Card | undefined>(undefined);
			const [inspection, setInspection] = createSignal<Inspection | undefined>(
				undefined,
			);
			entry = {
				sessionID,
				directory,
				refs: 0,
				cardGen: 0,
				inspectGen: 0,
				card,
				setCard,
				inspection,
				setInspection,
				inspectActive: 0,
			};
			entries.set(key, entry);
			ensureListener();
		}
		entry.refs++;
		return entry;
	};

	const releaseEntry = (entry: SessionEntry) => {
		entry.refs--;
		if (entry.refs <= 0) {
			entry.cardGen++;
			entry.inspectGen++;
			entries.delete(keyOf(entry.sessionID, entry.directory));
			maybeReleaseListener();
		}
	};

	const directoryFor = (sessionID: string) =>
		ctx.data?.session?.get(sessionID)?.location?.directory ??
		ctx.location?.directory;

	const openPanel = (tab?: PanelTab): boolean => {
		if (tab) setPanelTab(tab);
		if (!ctx.ui?.panel?.open) return false;
		return ctx.ui.panel.open("ocpt");
	};

	const togglePanel = (tab?: PanelTab): boolean => {
		if (!ctx.ui?.panel) return false;
		const active = ctx.ui.panel.current?.();
		if (active?.name === "ocpt" && (!tab || tab === panelTab())) {
			ctx.ui.panel.close();
			return false;
		}
		return openPanel(tab);
	};

	const runAction = async (
		sessionID: string,
		command: string,
		options?: { silent?: boolean },
	): Promise<ActionResult | undefined> => {
		const rpc = getRpc();
		if (!rpc.action) return undefined;
		const directory = directoryFor(sessionID);
		setBusyAction(command);
		try {
			const res = await rpc.action(
				{ sessionID, command },
				{ location: { directory } },
			);
			for (const entry of entries.values()) {
				if (entry.sessionID !== sessionID) continue;
				void refreshCard(entry);
				if (entry.inspectActive > 0) void refreshInspect(entry);
			}
			if (!options?.silent && ctx.ui?.toast?.show) {
				const heading = res.title ? `OCPT · ${res.title}` : "OCPT";
				ctx.ui.toast.show({
					title: heading,
					message: res.text.split("\n")[0] ?? res.text,
					variant: res.ok ? "info" : "warning",
					duration: res.ok ? 3500 : 6000,
				});
			}
			return res;
		} catch {
			if (!options?.silent && ctx.ui?.toast?.show) {
				ctx.ui.toast.show({
					title: "OCPT",
					message: "Could not complete action.",
					variant: "warning",
				});
			}
			return undefined;
		} finally {
			setBusyAction(null);
		}
	};

	const searchBrain = async (
		sessionID: string,
		params: {
			query: string;
			category?: string;
			status?: string;
			limit?: number;
		},
	): Promise<BrainSearchResult | undefined> => {
		const rpc = getRpc();
		if (!rpc.brainSearch) return undefined;
		return rpc
			.brainSearch(
				{ sessionID, ...params },
				{ location: { directory: directoryFor(sessionID) } },
			)
			.catch(() => undefined);
	};

	const inspectTask = async (
		sessionID: string,
		taskId: string,
	): Promise<InspectTaskResult | undefined> => {
		const rpc = getRpc();
		if (!rpc.inspectTask) return undefined;
		return rpc
			.inspectTask(
				{ sessionID, taskId },
				{ location: { directory: directoryFor(sessionID) } },
			)
			.catch(() => undefined);
	};

	return {
		ctx,
		panelTab,
		setPanelTab,
		sidebarTab,
		setSidebarTab,
		busyAction,
		subscribeCard(sessionID, directory) {
			const entry = acquire(sessionID, directory);
			void refreshCard(entry);
			return {
				card: entry.card,
				refresh: () => refreshCard(entry),
				release: () => releaseEntry(entry),
			};
		},
		subscribeInspect(sessionID, directory) {
			const entry = acquire(sessionID, directory);
			entry.inspectActive++;
			void refreshInspect(entry);
			return {
				inspection: entry.inspection,
				refresh: () => refreshInspect(entry),
				release: () => {
					entry.inspectActive = Math.max(0, entry.inspectActive - 1);
					releaseEntry(entry);
				},
			};
		},
		directoryFor,
		openPanel,
		togglePanel,
		runAction,
		searchBrain,
		inspectTask,
		dispose() {
			disposed = true;
			for (const entry of entries.values()) {
				entry.cardGen++;
				entry.inspectGen++;
			}
			entries.clear();
			if (offChanged) {
				offChanged();
				offChanged = undefined;
			}
		},
	};
}
