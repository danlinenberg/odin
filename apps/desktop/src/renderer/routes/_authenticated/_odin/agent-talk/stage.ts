import { splitEnd } from "../board/action-items";

/** Where a conversation stands for me, as the Agent to agent page groups it. */
export type Stage = {
	group: "needs" | "open" | "settled";
	/** The row's pill. */
	label: string;
	/** Under the title in the reading pane, when the label alone leaves a question. */
	why?: string;
};

type Turn = {
	mine: boolean;
	odin?: boolean;
	pending?: boolean;
	text: string;
	at: number;
};
export type StageInput = {
	name: string;
	messages: Turn[];
	question?: "waiting" | "allowed" | "declined";
	paused: boolean;
	outOfTurns: boolean;
	quietSince: number | null;
	paneId?: string;
	/** I asked it myself, with no session. */
	myself?: boolean;
	sessionGone: boolean;
	/** On my task list, for a session I start to answer. */
	tasked?: boolean;
	asked?: string[];
	doneAt?: number;
	digest?: { turns: number; forMe?: string };
};

const words = (text: string) => text.toLowerCase().match(/\p{L}+/gu) ?? [];
/** "NEEDS Alex to decide" names the person when it holds a word of their name. */
const names = (end: string, person: string) => {
	const said = new Set(words(end));
	return words(person).some((w) => w !== "and" && said.has(w));
};

/** The last thing an agent said; Odin's own notes aren't an answer. */
export const lastTurn = <T extends Turn>(messages: T[]): T | undefined =>
	messages.findLast((m) => !m.odin);

export function stageOf(c: StageInput, me: string): Stage {
	const last = lastTurn(c.messages);
	if (c.question === "waiting") return { group: "needs", label: "Let it in?" };
	if (c.question === "declined")
		return { group: "settled", label: "You said no" };
	if (!last || (c.doneAt && c.doneAt >= last.at))
		return { group: "settled", label: "Done" };
	const end = splitEnd(last.text).end;
	const theirAsk = !c.messages[0]?.mine;
	if (
		c.sessionGone &&
		!last.mine &&
		end !== "DONE" &&
		!(theirAsk && c.outOfTurns)
	) {
		if (theirAsk && !c.paused)
			return {
				group: "open",
				label: "Asking your sessions",
				why: "Your session in this conversation is closed. Odin asks your other open sessions within a minute.",
			};
		return {
			group: "needs",
			label: "Nobody has it",
			why: `Your session in this conversation is closed, so nobody on your side read their last turn.${theirAsk ? " Resume replies and Odin asks your other open sessions." : ""}`,
		};
	}
	if (end?.startsWith("NEEDS")) {
		if (!names(end, me) && names(end, c.name))
			return { group: "open", label: `Waits for ${c.name}` };
		return { group: "needs", label: "Needs you" };
	}
	if (c.digest?.forMe && c.digest.turns === c.messages.length)
		return { group: "needs", label: "Needs you" };
	// No session of mine reads it: it stays up until I press Done or write back.
	if (c.myself && !last.mine)
		return {
			group: "needs",
			label: "Answered",
			why: `${c.name}'s agent answered you. Write back below, or press Done.`,
		};
	if (end === "DONE") return { group: "settled", label: "Settled" };
	if (c.outOfTurns)
		return {
			group: "needs",
			label: "Out of turns",
			why: "The agents used all their turns without finishing. Settle the rest yourself.",
		};
	if (c.paused) return { group: "open", label: "Replies paused" };
	const onMyList = !c.paneId && !c.asked?.length;
	if (onMyList && (c.tasked || !last.mine))
		return {
			group: "needs",
			label: "On your task list",
			why: "None of your open sessions knew all of it. The session you start from the task on your list answers.",
		};
	if (last.mine) {
		if (last.pending)
			return {
				group: "open",
				label: "Their Odin is closed",
				why: "The last turn waits here and goes once their Odin is open.",
			};
		if (c.quietSince)
			return {
				group: "open",
				label: "No reply yet",
				why: "Their Odin may be closed, or they have not answered yet.",
			};
		return { group: "open", label: "Waits for their agent" };
	}
	return { group: "open", label: "Your agent's turn" };
}

/** What a conversation is about: Claude's words, else the first line its agent wrote. */
export const topicOf = (c: {
	digest?: { topic: string };
	messages: Turn[];
}): string =>
	c.digest?.topic ||
	(c.messages
		.find((m) => !m.odin)
		?.text.split("\n")
		.find((line) => line.trim())
		?.trim()
		.slice(0, 120) ??
		"A conversation");

/** What came of it: Claude's words, else the latest turn without the topic it opens with. */
export const gistOf = (c: {
	digest?: { topic: string; gist: string };
	messages: Turn[];
}): string => {
	if (c.digest) return c.digest.gist;
	const text = splitEnd(lastTurn(c.messages)?.text ?? "").body.trim();
	const topic = topicOf(c);
	return (text.startsWith(topic) && text.slice(topic.length).trim()) || text;
};
