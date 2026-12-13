import { useEffect, useRef } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { useDangerMode, useOpenChats } from "renderer/stores/danger-mode";
import { useGsdLimits, useGsdSessionAllow } from "renderer/stores/gsd-limits";
import { useGsdModeEnabled } from "renderer/stores/gsd-mode-enabled";
import { useTabsStore } from "renderer/stores/tabs/store";
import { GSD_ALLOW_ALL, gsdBrief } from "shared/gsd-policy";
import { CROW_TAG } from "shared/odin-tags";
import { usePaneMeta } from "../hooks/usePaneMeta";
import { ChatView } from "./ChatView";

/**
 * Autopilot for sessions whose chat isn't on screen: their `!` commands run,
 * their menus get answered and Claude is told to carry on, on any page, with
 * nobody watching. A session's open chat does that itself, so it is skipped.
 */
export function GsdBackground() {
	const on = useDangerMode((state) => state.on);
	const open = useOpenChats((state) => state.count);
	const ids = Object.keys(on).filter((paneId) => !open[paneId]);
	useGsdForEverySession();
	// Main answers the Slack send hook: tell it which cards have "Let this
	// session send Slack messages".
	const slackSendPanes = useTabsStore((state) =>
		Object.keys(state.panes)
			.filter((paneId) => state.panes[paneId]?.odinSlackSend)
			.sort()
			.join("\n"),
	);
	useEffect(() => {
		electronTrpcClient.slack.setSendPanes
			.mutate({ paneIds: slackSendPanes ? slackSendPanes.split("\n") : [] })
			.catch(() => {});
	}, [slackSendPanes]);
	// The guard on sessions' own tool calls runs in main: tell it who is in Autopilot.
	// So does the brief its hook hands Claude with each prompt, with the limits.
	const gsdPanes = Object.keys(on).sort().join("\n");
	const merge = useGsdLimits((state) => state.merge);
	const destructive = useGsdLimits((state) => state.destructive);
	const sensitive = useGsdLimits((state) => state.sensitive);
	const lifted = useGsdSessionAllow((state) => state.panes);
	useEffect(() => {
		const all = gsdBrief(GSD_ALLOW_ALL);
		electronTrpcClient.terminal.setGsdPanes
			.mutate({
				paneIds: gsdPanes ? gsdPanes.split("\n") : [],
				brief: gsdBrief({ merge, destructive, sensitive }),
				briefs: Object.fromEntries(Object.keys(lifted).map((id) => [id, all])),
			})
			.catch(() => {});
	}, [gsdPanes, merge, destructive, sensitive, lifted]);
	return (
		<>
			{ids.map((paneId) => (
				<GsdRunner key={paneId} paneId={paneId} />
			))}
		</>
	);
}

/**
 * Autopilot for every session: each Claude session goes on as it appears,
 * except the ones you switched off by hand.
 */
function useGsdForEverySession() {
	const global = useGsdModeEnabled((s) => s.enabled && s.global);
	const panes = useTabsStore((state) => state.panes);
	const metaIds = usePaneMeta((state) => state.sessionIdByPane);
	const on = useDangerMode((state) => state.on);
	const off = useDangerMode((state) => state.off);
	// The board's own poll of live terminals, so both agree on what is live.
	const { data: daemonSessions } =
		electronTrpc.terminal.listDaemonSessions.useQuery(undefined, {
			refetchInterval: 5_000,
			enabled: global,
		});
	const added = useRef(new Set<string>());
	useEffect(() => {
		if (!global) {
			added.current.clear();
			return;
		}
		if (!daemonSessions) return;
		const add = gsdToSwitchOn(
			Object.keys(panes).filter(
				(paneId) =>
					// Huginn answers questions and changes settings: never in Autopilot.
					!panes[paneId]?.odinTags?.includes(CROW_TAG) &&
					(panes[paneId]?.claudeSessionId || metaIds[paneId]),
			),
			new Set(
				daemonSessions.sessions
					.filter((session) => session.isAlive)
					.map((session) => session.sessionId),
			),
			on,
			off,
			added.current,
		);
		if (!add.length) return;
		useDangerMode.setState((state) => ({
			on: {
				...state.on,
				...Object.fromEntries(add.map((id) => [id, true as const])),
			},
		}));
	}, [global, panes, metaIds, on, off, daemonSessions]);
}

/**
 * The sessions Autopilot for every session switches on now: live ones not on
 * yet, not switched off by hand, and not already switched on since their
 * terminal came up. So a session that ended goes on again when it is resumed,
 * and one whose terminal outlives Claude is not switched back on in a loop.
 */
export function gsdToSwitchOn(
	sessions: string[],
	alive: Set<string>,
	on: Record<string, true>,
	off: Record<string, true>,
	added: Set<string>,
): string[] {
	for (const paneId of added) if (!alive.has(paneId)) added.delete(paneId);
	const add = sessions.filter(
		(paneId) =>
			alive.has(paneId) && !on[paneId] && !off[paneId] && !added.has(paneId),
	);
	for (const paneId of add) added.add(paneId);
	return add;
}

function GsdRunner({ paneId }: { paneId: string }) {
	const pane = useTabsStore((state) => state.panes[paneId]);
	const workspaceId = useTabsStore(
		(state) => state.tabs.find((tab) => tab.id === pane?.tabId)?.workspaceId,
	);
	const metaSessionId = usePaneMeta((state) => state.sessionIdByPane[paneId]);
	const sessionId = pane?.claudeSessionId ?? metaSessionId ?? null;
	if (!pane || !workspaceId || !sessionId) return null;
	return (
		<ChatView
			headless
			paneId={paneId}
			sessionId={sessionId}
			cwd={pane.cwd ?? pane.initialCwd ?? pane.odinCwd ?? undefined}
			workspaceId={workspaceId}
			working={pane.status === "working"}
			onShowTerminal={() => {}}
		/>
	);
}
