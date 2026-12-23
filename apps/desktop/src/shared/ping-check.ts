/** The line a session pings a "Ping me when..." watch with: its id, the word, the detail. */
export const PING_LINE =
	/^[\s>*_`]*ODIN PING(?:\s+(\d+))?:\s*(HAPPENED|NEW|GAVE UP)\b[\s*_`]*-?\s*(.*)$/gim;

/** Action items other than "none". */
const OPEN_ITEMS = /^\W*ACTION ITEMS\W*(?!\W*none\b)\w/im;

interface Block {
	type?: string;
	text?: string;
	name?: string;
}

interface Entry {
	type?: string;
	isMeta?: boolean;
	isSidechain?: boolean;
	subtype?: string;
	isCompactSummary?: boolean;
	isApiErrorMessage?: boolean;
	/** What started the turn, on its first line: "human", "scheduled", "task_notification"... */
	turnOrigin?: string;
	attachment?: { type?: string };
	message?: { content?: unknown };
}

const blocksOf = (content: unknown): Block[] =>
	typeof content === "string"
		? [{ type: "text", text: content }]
		: Array.isArray(content)
			? content
			: [];

/** Something you have to see: a ping, an open action item, a question or an error. */
function speaksUp(entry: Entry): boolean {
	return (
		!!entry.isApiErrorMessage ||
		blocksOf(entry.message?.content).some((block) =>
			block.type === "tool_use"
				? block.name === "AskUserQuestion" || block.name === "ExitPlanMode"
				: block.type === "text" &&
					((block.text ?? "").search(PING_LINE) >= 0 ||
						OPEN_ITEMS.test(block.text ?? "")),
		)
	);
}

/**
 * Tells which transcript lines belong to a "Ping me when..." check that has
 * nothing to say: the hourly "nothing yet, still watching" turns buried the
 * conversation. Feed it every line in order. A check that does speak up shows
 * from that line on, and any other scheduled turn shows whole.
 */
export function quietCheckReader(): (line: object) => boolean {
	let quiet = false;
	return (line) => {
		const entry = line as Entry;
		// Claude can compact in the middle of a check: that row shows.
		if (entry.subtype === "compact_boundary" || entry.isCompactSummary)
			return false;
		if (entry.isSidechain) return quiet;
		if (entry.attachment?.type === "queued_command") quiet = false;
		else if (entry.type === "user") {
			const blocks = blocksOf(entry.message?.content);
			if (entry.turnOrigin === "scheduled")
				quiet = blocks.some((block) =>
					/ODIN PING|Ping me when/i.test(block.text ?? ""),
				);
			else if (
				entry.turnOrigin ||
				(!entry.isMeta && blocks.some((block) => block.type !== "tool_result"))
			)
				quiet = false;
		} else if (quiet && entry.type === "assistant" && speaksUp(entry))
			quiet = false;
		return quiet;
	};
}
