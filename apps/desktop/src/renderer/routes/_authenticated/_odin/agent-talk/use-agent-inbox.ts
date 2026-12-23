import { useMemo } from "react";
import {
	type ElectronRouterOutputs,
	electronTrpc,
} from "renderer/lib/electron-trpc";
import { type Stage, stageOf } from "./stage";

export type InboxRow = ElectronRouterOutputs["agentTalk"]["all"][number] & {
	stage: Stage;
};

/**
 * Every conversation with where it stands, and the teammate matches still
 * open. The Agent to agent page lists them; the rail counts what needs me.
 */
export function useAgentInbox(refetchInterval: number) {
	const settings = electronTrpc.agentTalk.settings.useQuery().data;
	const on = settings?.on === true;
	const me = settings?.name ?? "";
	const { data: all } = electronTrpc.agentTalk.all.useQuery(undefined, {
		enabled: on,
		refetchInterval,
	});
	const { data: open } = electronTrpc.agentTalk.matches.useQuery(undefined, {
		enabled: on,
		refetchInterval,
	});
	const rows = useMemo<InboxRow[]>(
		() => (on ? (all ?? []) : []).map((c) => ({ ...c, stage: stageOf(c, me) })),
		[on, all, me],
	);
	// A match I said no to stays in its session's drawer only.
	const matches = useMemo(
		() => (on ? (open ?? []) : []).filter((m) => !m.declined),
		[on, open],
	);
	const needsCount =
		rows.filter((r) => r.stage.group === "needs").length +
		matches.filter((m) => !m.waiting).length;
	return { settings, on, rows, matches, needsCount };
}
