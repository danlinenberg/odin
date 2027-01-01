import { PING_LINE } from "shared/ping-check";
import { plainText } from "../all/all-items";
import {
	actionItemList,
	isOwnMessage,
	noActionItems,
	splitActionItems,
} from "../board/action-items";
import type { BriefMessage } from "../board/brief";

/** One round of a task: what you said, and what Odin came back with. */
export interface TimelineStep {
	id: string;
	at: string | null;
	/** Your words, null for the start of the task and for Odin's own notes. */
	you: string | null;
	/** Odin's last message in the round, null while it has said nothing yet. */
	odin: string | null;
}

/**
 * A session's messages as the rounds of its task, oldest first. The first
 * message is the task itself, which the timeline already opens with. A note
 * Odin typed into the session goes on the round it landed in.
 */
export function stepsOf(
	messages: readonly BriefMessage[],
	read: (text: string) => string | null,
): TimelineStep[] {
	const steps: TimelineStep[] = [];
	for (const message of messages) {
		const step = steps.at(-1);
		if (message.role === "assistant") {
			if (!message.text.trim()) continue;
			if (step) {
				step.odin = odinWords(message.text);
				step.at = message.at ?? step.at;
			} else
				steps.push({
					id: "0",
					at: message.at,
					you: null,
					odin: odinWords(message.text),
				});
			continue;
		}
		const said = read(message.text);
		if (!said) continue;
		const text = withImagePaths(said, message.imagePaths);
		if (step && !isOwnMessage(text)) continue;
		// Two messages in a row are one ask.
		if (step && !step.odin) {
			step.you = step.you ? `${step.you}\n${text}` : step.you;
			continue;
		}
		steps.push({
			id: String(steps.length),
			at: message.at,
			you: steps.length ? text : null,
			odin: null,
		});
	}
	return steps;
}

/** A message with its images named by path, as you attached them. */
const withImagePaths = (text: string, paths: string[] = []): string =>
	paths.length === 0
		? text
		: [text.replace(/\[Image #\d+\]\s*/g, "").trim(), ...paths]
				.filter(Boolean)
				.join("\n");

/**
 * When the session last took a message. Not how many it took: a transcript
 * read keeps only the last 500 messages, so that count can stay the same.
 */
export const lastHeard = (messages: readonly BriefMessage[]): string | null =>
	messages.findLast((message) => message.role === "user")?.at ?? null;

/**
 * Your words: an answer to an action item without the item it repeats, and a
 * "Ping me when..." without the rules Odin adds for Claude (ReplyWatch.tsx).
 */
export const myWords = (text: string): string =>
	text
		.replace(/^Action item \d+ \(.*\): /gm, "")
		.replace(/^This session restarted, and the checks .*\n/, "")
		.replace(
			/\n(Count only what the condition|Cancel every check)[\s\S]*$/,
			"",
		);

const PINGS: Record<string, string> = {
	HAPPENED: "It happened",
	NEW: "New",
	"GAVE UP": "Odin stopped watching",
};

/** Odin's words, the line that fires a "Ping me when..." as a person says it. */
const odinWords = (text: string): string =>
	text.replace(PING_LINE, (_line, _id, word: string, detail: string) =>
		[PINGS[word.toUpperCase()], detail].filter(Boolean).join(": "),
	);

/** A reply in one line: its first words, without the action items under it. */
export function gist(text: string, max = 180): string {
	const { body } = splitActionItems(text);
	const line = plainText(
		(body || text).split(/\n\s*\n/).find((part) => plainText(part)) ?? "",
	);
	if (line.length <= max) return line;
	const cut = line.slice(0, max);
	return `${cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : max)}…`;
}

/** A reply as its words and the things it asks of you. */
export function asksOf(text: string): { body: string; asks: string[] } {
	const { body, actions } = splitActionItems(text);
	return {
		body: actions === null ? text : body,
		asks: actions && !noActionItems(actions) ? actionItemList(actions) : [],
	};
}
