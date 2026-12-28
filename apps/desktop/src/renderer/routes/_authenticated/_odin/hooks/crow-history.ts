import type { electronTrpc } from "renderer/lib/electron-trpc";
import { useTabsStore } from "renderer/stores/tabs/store";
import { sessionIdOf, sessionLink } from "./on-screen";

type Utils = ReturnType<typeof electronTrpc.useUtils>;

const MAX_HITS = 12;
/** How many sessions one search reads: searchSessions' maxFiles. */
const SEARCHED = 400;
/** Under what Claude Code keeps of one command's output (30,000). */
const MAX_REPLY = 24_000;
const MAX_TURN = 3_000;

const clip = (text: string, max: number) =>
	text.length > max ? `${text.slice(0, max)}...` : text;

/** The newest turns that fit, oldest first, each cut to a readable length. */
export function newestTurns(
	messages: { role: "user" | "assistant"; text: string; at: string | null }[],
	max = MAX_REPLY,
): { text: string; left: number } {
	// Tags lead what Claude Code files as yours: notices, command output.
	const turns = messages.filter(
		({ role, text }) => text.trim() && !(role === "user" && /^\s*</.test(text)),
	);
	const kept: string[] = [];
	let size = 0;
	for (const { role, text, at } of turns.toReversed()) {
		const turn = `[${role === "user" ? "me" : "Claude"}${at ? `, ${at.slice(0, 16)}` : ""}] ${clip(text.trim(), MAX_TURN)}`;
		if (kept.length > 0 && size + turn.length > max) break;
		size += turn.length;
		kept.push(turn);
	}
	return {
		text: kept.reverse().join("\n\n"),
		left: turns.length - kept.length,
	};
}

/**
 * The raven's action=history: search every session of this profile, finished
 * ones too (`q`, or the newest ones without it), or read one (`session`, a
 * conversation id or a board paneId). The same search as the Done tab's.
 */
export async function sessionHistory(
	args: Record<string, string>,
	utils: Utils,
	profileId: string,
): Promise<string> {
	if (args.session) {
		const pane = useTabsStore.getState().panes[args.session];
		const sessionId = pane ? sessionIdOf(pane) : args.session;
		if (!sessionId) return "This session has no conversation yet.";
		const read = await utils.client.terminal.readClaudeTranscript.query({
			sessionId,
		});
		const { text, left } = newestTurns(read.messages);
		return [
			`${pane?.userTitle ?? pane?.odinTaskTitle ?? read.title ?? "Session"} - link: ${sessionLink(sessionId)}`,
			read.prompt && `It was asked: ${clip(read.prompt, MAX_TURN)}`,
			`Its newest turns${left ? ` (earlier ones aren't shown; the whole log, one JSON turn a line, to grep: ${read.path})` : ""}:`,
			text,
		]
			.filter(Boolean)
			.join("\n\n");
	}
	const query = (args.q ?? "").trim();
	const found = await utils.client.terminal.searchClaudeSessions.query({
		query,
		limit: MAX_HITS,
		profileId,
	});
	return JSON.stringify({
		sessions: found.sessions.map((session) => ({
			session: session.sessionId,
			title: session.title,
			link: sessionLink(session.sessionId),
			lastActive: new Date(session.updatedAt).toISOString().slice(0, 16),
			asked: session.prompt ? clip(session.prompt, 300) : undefined,
			from: session.person ?? undefined,
			said: session.snippets.map(
				({ role, text }) => `${role === "user" ? "me" : "Claude"}: ${text}`,
			),
		})),
		// A search stops at the newest few hundred: say so, never "there is none".
		note:
			query && found.scanned >= SEARCHED
				? `Searched the newest ${found.scanned} sessions. For an older one, grep the logs in ~/.claude/projects.`
				: undefined,
	});
}
