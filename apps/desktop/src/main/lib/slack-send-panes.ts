import { readOdinConfig } from "../../lib/trpc/routers/odin-config";
import { appState } from "./app-state";

/**
 * The sessions ticked "Let this session send Slack messages" on their card.
 * The renderer owns the tick (it is stored on the pane) and sends the list
 * here when it changes; until it has, after a restart, the saved panes answer.
 */
let sent: Set<string> | null = null;

function ticked(): Set<string> {
	if (sent) return sent;
	try {
		return new Set(
			Object.entries(appState.data.tabsState.panes ?? {})
				.filter(([, pane]) => pane.odinSlackSend)
				.map(([paneId]) => paneId),
		);
	} catch {
		// App state not loaded yet: nobody has the tick.
		return new Set();
	}
}

export function setSlackSendPanes(paneIds: string[]): void {
	sent = new Set(paneIds);
}

/** Whether any session has the tick: Claude's deny rules can't stay then, and the hook holds the block. */
export const anySessionMaySendSlack = (): boolean => ticked().size > 0;

/**
 * May this session send or schedule a Slack message as the user? Yes when
 * Settings lets every session, or when its card has the tick.
 */
export function sessionMaySendSlack(
	paneId: string,
	everySession = readOdinConfig().slackSendAllowed === true,
	panes: ReadonlySet<string> = ticked(),
): boolean {
	return everySession || panes.has(paneId);
}
