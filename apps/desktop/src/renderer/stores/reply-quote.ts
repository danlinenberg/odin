import { plainText } from "renderer/routes/_authenticated/_odin/hooks/usePaneMeta";
import { create } from "zustand";

const QUOTE_LENGTH = 200;
const QUOTE_MARK = "> You wrote: ";
const FILE_PATH =
	/(^|[\s("'=:[])(?:~|\/(?:Users|home|private|tmp|var)(?=\/))\/(?:[^\s/]+\/)*([^\s/]+)/g;

export const useReplyQuote = create<{
	byPane: Record<string, string>;
	quote: (paneId: string, reply: string) => void;
	clear: (paneId: string) => void;
}>()((set) => ({
	byPane: {},
	quote: (paneId, reply) =>
		set((s) => ({ byPane: { ...s.byPane, [paneId]: quoteOf(reply) } })),
	clear: (paneId) =>
		set((s) => {
			const { [paneId]: _, ...rest } = s.byPane;
			return { byPane: rest };
		}),
}));

export function quoteOf(reply: string): string {
	const text = reply
		.split("\n")
		.filter((line) => !line.trim().startsWith("```"))
		.map((line) => plainText(line.replace(/^\s*(#+|[-*>]|\d+\.)\s+/, "")))
		.filter(Boolean)
		.join(" ")
		.replace(FILE_PATH, "$1$2");
	return text.length > QUOTE_LENGTH
		? `${text.slice(0, QUOTE_LENGTH - 1).trimEnd()}…`
		: text;
}

export const canCarryQuote = (message: string) =>
	!/^\/[\w:-]+(\s|$)/.test(message);

export const withQuote = (message: string, quote: string) =>
	`${QUOTE_MARK}${quote}${message && `\n\n${message}`}`;

export function splitQuote(message: string): { quote: string; said: string } {
	if (!message.startsWith(QUOTE_MARK)) return { quote: "", said: message };
	const [quote = "", ...said] = message.slice(QUOTE_MARK.length).split("\n\n");
	return { quote, said: said.join("\n\n") };
}
