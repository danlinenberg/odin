import {
	GSD_ALLOW_NOTHING,
	type GsdAllow,
	isForbiddenItem,
	isMergeItem,
	isSendItem,
} from "shared/gsd-policy";
import { CONNECT_NOTE_START } from "shared/session-group";
import {
	actionItemEntries,
	actionItemLines,
	actionItemsHeading,
	withActionItemsHeading,
} from "./brief";

export { actionItemEntries } from "./brief";

/**
 * Reading a reply's ACTION ITEMS block: where it starts, its items, their
 * [A | B] choices, and which kind each is. Pure, so the board's chat and the
 * iPhone app (renderer/mobile) read a reply the same way.
 */

/**
 * Split a reply at its ACTION ITEMS line, in any of the shapes agents write it
 * ("ACTION ITEMS:", "## Action items", "**ACTION ITEMS:** none ..."). Whatever
 * follows on that line stays with the items.
 */
export function splitActionItems(text: string): {
	body: string;
	actions: string | null;
} {
	text = withActionItemsHeading(text);
	const match = actionItemsHeading(text);
	if (match?.index === undefined) return { body: text, actions: null };
	const rest = text.slice(match.index + match[0].length);
	return {
		body: text.slice(0, match.index).trim(),
		actions: `${match[1] ?? ""}${rest}`.trim() || null,
	};
}

/** An item that asks you to sign off - it gets an Approve button, "(you only)" or not. */
export function isApprovalItem(item: string): boolean {
	return /^\W*approve\b/i.test(item);
}

/**
 * An item asking to move a remote session to your computer ("Move this
 * session to my computer"): the agent on the host is blocked on something
 * only the computer has. It gets a Move button that brings the session here.
 */
export function isMoveHereItem(item: string): boolean {
	return /^\W*move\s+(?:this|the)\s+(?:session|conversation)\s+(?:to|onto)\s+(?:my|this|your)\s+(?:computer|mac|laptop)\b/i.test(
		item,
	);
}

/**
 * The page of an item asking you to sign in to a site in Odin's browser ("Sign
 * in to Acme in Odin's browser: <link>"), else null. It gets a Sign in button.
 */
export function signInUrl(item: string): string | null {
	if (
		!/^\W*sign\s+in\b/i.test(item) ||
		!/\bOdin['\u2019]s\s+(?:in-app\s+)?browser\b/i.test(item)
	)
		return null;
	return (
		item.match(/https?:\/\/[^\s<>()[\]`]*[^\s<>()[\]`.,;:!?'"*]/)?.[0] ?? null
	);
}

/** What the session hears once you are signed in. */
export const SIGNED_IN_REPLY =
	"I signed in. Your page in Odin's browser has the sign-in too: open it again and go on.";

/** The numbered or bulleted lines of an ACTION ITEMS block; [] for "none". */
export const actionItemList = actionItemLines;

/** An ACTION ITEMS block that says nothing is left ("none - shipped"). */
export function noActionItems(actions: string): boolean {
	return (
		/^[\W\d]*none\b/i.test(actions) && actionItemList(actions).length === 0
	);
}

/**
 * An item that asks you to tell Claude something - a choice, a value, a
 * preference. It gets a reply box instead of a bare "Do it".
 */
export function isAnswerItem(item: string): boolean {
	return (
		!isDoneItem(item) &&
		/^\W*(tell|answer|decide|choose|pick|confirm|let me know|say)\b/i.test(item)
	);
}

/**
 * "Tell me when you have authorized X" - the only reply is "done", so it gets
 * a Done button and no reply box.
 */
export function isDoneItem(item: string): boolean {
	return (
		/^\W*(tell me|let me know)\s+(when|once|after)\b/i.test(item) &&
		itemOptions(item).options.length === 0
	);
}

/**
 * The choices Claude offered as a trailing "[A | B | C]", and the item without
 * them. The launch prompt asks for that shape; no brackets means no choices.
 */
export function itemOptions(item: string): { text: string; options: string[] } {
	// Claude sometimes writes the choices as separate brackets, "[A] [B] [C]" or
	// "[A] / [B]": read two or more of them (not links) at the end as "[A | B | C]".
	// One bracket alone is a choice only right after a colon ("Reviewers: [ask ____]").
	const run = item.match(
		/((?:\[[^[\]|]+\](?!\()\s*(?:(?:\/|,|or\b)\s*)?){2,}|(?<=:\s*)\[[^[\]|]+\](?!\()\s*)(?=(?:\(you only\))?(?:\s*(?:https?:\/\/\S+|\[[^\]]*\]\([^)]*\)))?\W*$)/i,
	);
	if (run?.index !== undefined) {
		const options = [...(run[1] ?? "").matchAll(/\[([^\]]*)\]/g)].map((m) =>
			m[1]?.trim(),
		);
		// The trailing "|" lets a single choice pass the "[A | B]" match below.
		item =
			`${item.slice(0, run.index)}[${options.join(" | ")}${options.length === 1 ? " |" : ""}] ${item.slice(run.index + (run[1] ?? "").length)}`.trim();
	}
	// An option may hold a link ("after [#826](url) merges"); a button shows its words.
	// A trailing "(you only)" still counts: you pick, so the choices are buttons.
	// So does the item's link after them - "Decide #903 [merge | close] <url>" - which stays in the text.
	const match = item.match(
		/\s*\[((?:[^[\]]|\[[^\]]*\]\([^)]*\))*\|(?:[^[\]]|\[[^\]]*\]\([^)]*\))*)\](?!\()\s*(?:\(you only\))?(\s*(?:https?:\/\/\S+|\[[^\]]*\]\([^)]*\)))?\W*$/i,
	);
	if (match?.index === undefined) return { text: item, options: [] };
	const link = match[2]?.trim();
	return {
		text: item.slice(0, match.index) + (link ? ` ${link}` : ""),
		options: (match[1] ?? "")
			.split("|")
			.map((option) =>
				option
					.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
					.trim()
					// The prompt asks for "Odin builds it", but Claude still slips in its own
					// name as the actor. Only a leading "Claude <verb>s" - "Claude app data" stays.
					.replace(/^Claude(?=\s+[a-z]+s\b)/, "Odin"),
			)
			.filter(Boolean),
	};
}

/**
 * What an item's button sends: the typed answer, "Done" for a "tell me when"
 * item, else nothing - and Claude is asked to do the item itself.
 */
export function itemReply(item: string, answer: string): string | undefined {
	const typed = answer.trim();
	if (typed) return typed;
	return !isApprovalItem(item) && isDoneItem(item) ? "Done" : undefined;
}

/** Claude marks what it can't do "(you only)", and only you can sign in; handing it back is a dead-end turn. */
export function isYouOnly(item: string): boolean {
	return (
		(/\(you only\)\W*$/i.test(item) || !!signInUrl(item)) &&
		!isApprovalItem(item) &&
		!isAnswerItem(item) &&
		itemOptions(item).options.length === 0
	);
}

/**
 * An item Claude left because its own rules forbid it ("my rules forbid it", "not
 * allowed"), "(you only)" or not: "Do it" only gets the same refusal, so its button
 * is Allow once, which lifts the rule for that one item.
 */
export function isAllowOnceItem(item: string): boolean {
	return (
		isForbiddenItem(item) &&
		!isApprovalItem(item) &&
		!isAnswerItem(item) &&
		!isDoneItem(item) &&
		itemOptions(item).options.length === 0
	);
}

/** What Allow once answers the item with: an exception for this item only, not the rule gone. */
export const ALLOW_ONCE_REPLY =
	"One-time approval: do it yourself this once, as an exception to the rule that stopped you. It covers this item only - the rule still holds for everything else. If a hook or missing access still blocks it, say so.";

/** A `! command` block: the command without the `!`, where it starts, and a `#` label written inside it. */
type BangBlock = { command: string; index: number; label?: string };

/**
 * Every `! command` block in `text`, in order. The asked-for shape is a block whose first line starts with `!`.
 * Claude sometimes writes the `!` as the fence's language instead (```!), with `#` label lines above the command:
 * that is the same intent, so it runs too, and the label lines name its button.
 */
function bangBlocks(text: string): BangBlock[] {
	const blocks: BangBlock[] = [];
	for (const match of text.matchAll(/```[^\n]*\n\s*!([\s\S]*?)\n?```/g))
		blocks.push({
			command: outdent(match[1] ?? "", fenceIndent(text, match.index)).trim(),
			index: match.index ?? 0,
		});
	for (const match of text.matchAll(/```![ \t]*\n([\s\S]*?)\n?```/g)) {
		const lines = outdent(match[1] ?? "", fenceIndent(text, match.index)).split(
			"\n",
		);
		// A ```! block whose first line already starts with `!` is the asked-for shape: the first loop has it.
		if ((lines.find((line) => line.trim()) ?? "").trim().startsWith("!"))
			continue;
		const labels: string[] = [];
		while (lines.length && /^\s*(#|$)/.test(lines[0] ?? ""))
			labels.push((lines.shift() ?? "").trim().replace(/^#+\s*/, ""));
		blocks.push({
			command: lines.join("\n").trim(),
			index: match.index ?? 0,
			label: labels.filter(Boolean).join(" ") || undefined,
		});
	}
	// And sometimes the command starts on the fence line, with nothing inside (```!download /x/y.md)
	// or the rest inside (```!download, then the path): same intent.
	for (const match of text.matchAll(
		/```!(\S[^\n]*)\n([\s\S]*?)\n?[ \t]*```/g,
	)) {
		const inside = outdent(match[2] ?? "", fenceIndent(text, match.index));
		// A first line that starts with `!` is the asked-for shape: the first loop has it.
		if (inside.trim().startsWith("!")) continue;
		blocks.push({
			command: `${match[1]?.trim()} ${inside.trim()}`.trim(),
			index: match.index ?? 0,
		});
	}
	return blocks
		.filter((block) => block.command)
		.sort((a, b) => a.index - b.index);
}

/** The spaces before the fence that opens at `index`: a block under a list item sits that far in. */
function fenceIndent(text: string, index = 0): number {
	const lineStart = text.lastIndexOf("\n", index - 1) + 1;
	return text.slice(lineStart, index).match(/^[ \t]*/)?.[0].length ?? 0;
}

/**
 * Each line without the block's own indent - up to `indent` leading spaces, no more. A block under
 * a list item would otherwise run with the item's indent on every line after the first, and a
 * heredoc's `EOF` then never ends it.
 */
function outdent(body: string, indent: number): string {
	if (!indent) return body;
	const margin = new RegExp(`^[ \\t]{0,${indent}}`);
	return body
		.split("\n")
		.map((line) => line.replace(margin, ""))
		.join("\n");
}

/** The `! command` blocks Claude hands you to run in the session, without the `!`. */
export function bangCommands(text: string): string[] {
	return bangBlocks(text).map((block) => block.command);
}

/**
 * The fenced blocks under an item that are not `!` commands - a ```sql query,
 * a config snippet - shown under the item as code. The `!` ones become Run
 * buttons instead.
 */
export function itemSnippets(fences: string[]): string[] {
	return fences.filter((fence) => bangCommands(fence).length === 0).map(dedent);
}

/** Drops the indent a block takes from sitting under a list item: four spaces would turn its fence into plain text. */
function dedent(block: string): string {
	const lines = block.split("\n");
	const indent = Math.min(
		...lines
			.filter((line) => line.trim())
			.map((line) => line.match(/^[ \t]*/)?.[0].length ?? 0),
	);
	return lines.map((line) => line.slice(indent)).join("\n");
}

/**
 * The command of a `!local command` block: one Claude hands you for your own
 * computer rather than its session (a remote session runs on its host). Null
 * for an ordinary `!` command.
 */
export function localCommand(command: string): string | null {
	return command.match(/^local\s+([\s\S]+)$/)?.[1]?.trim() || null;
}

/**
 * The host file of a `!download <path>` block: one a remote session hands you
 * to copy from its host to this computer's Downloads folder. Null for any
 * other command.
 */
export function downloadPath(command: string): string | null {
	const path = command.match(/^download\s+(.+)$/)?.[1]?.trim();
	return path?.replace(/^(["'])(.*)\1$/, "$2") || null;
}

/**
 * The screen of a `!view <port> <password>` block: a VNC server a remote
 * session started on its host (localhost only), which Odin shows in the
 * session's drawer (HostScreenView). Null for any other command.
 */
export function viewTarget(
	command: string,
): { port: number; password: string } | null {
	const match = command.match(/^view\s+(\d{1,5})\s+(\S+)$/);
	const port = Number(match?.[1]);
	return match && port > 0 && port < 65536
		? { port, password: match[2] ?? "" }
		: null;
}

/**
 * The server of a `!port <port>` or `!port <port> <path>` block: one a remote
 * session started on its host (localhost only), which Odin tunnels to this
 * computer and opens at `path` ("" or one that starts with a slash). Null for
 * any other command.
 */
export function portTarget(
	command: string,
): { port: number; path: string } | null {
	const match = command.match(/^port\s+(\d{1,5})(?:\s+(\S+))?$/);
	const port = Number(match?.[1]);
	return match && port > 0 && port < 65536
		? { port, path: match[2] ? `/${match[2].replace(/^\/+/, "")}` : "" }
		: null;
}

/**
 * The commands Autopilot runs on its own from a reply: every `!`,
 * `!local` and `!download` block, in the order written. A `!view` or `!port`
 * block opens something on your screen rather than doing work, so it keeps
 * its button.
 */
export function autoRunCommands(text: string): string[] {
	return bangCommands(text).filter(
		(command) => !viewTarget(command) && !portTarget(command),
	);
}

/**
 * An item Claude left for a major architecture decision (a new service or
 * storage, how parts talk, a new dependency, anything costly to undo): Autopilot
 * never decides it for you, so it is neither handed back nor questioned.
 */
export function isArchitectureItem(item: string): boolean {
	return /\barchitecture decision\b/i.test(item);
}

/**
 * The items Autopilot may hand back or question: not one with a `!` block
 * under it. Autopilot runs every command it may, so one still waiting when the
 * turn ends was held, and its Run button is yours: handing it back only loops.
 */
function unrunItems(actions: string): string[] {
	return actionItemEntries(actions)
		.filter(({ fences }) => !fences.some((fence) => bangCommands(fence).length))
		.map(({ text }) => text);
}

/**
 * The items a reply left for you alone - "(you only)", or a move to your
 * computer - that Autopilot may still question: not a merge while it may not
 * merge.
 */
export function gsdYouOnly(
	text: string,
	allow: GsdAllow = GSD_ALLOW_NOTHING,
): string[] {
	const { actions } = splitActionItems(text);
	if (!actions || noActionItems(actions)) return [];
	return unrunItems(actions).filter(
		(item) =>
			(isYouOnly(item) || isMoveHereItem(item)) &&
			!isArchitectureItem(item) &&
			(allow.merge || !isMergeItem(item)) &&
			!isSendItem(item) &&
			!isForbiddenItem(item),
	);
}

/**
 * The items a reply left open that Autopilot hands back for Claude to do or
 * decide: not "(you only)", a move to your computer, an architecture decision,
 * a merge while it may not merge, a send, booking or payment, or what the
 * session's own rules forbid it.
 */
export function gsdOpen(
	text: string,
	allow: GsdAllow = GSD_ALLOW_NOTHING,
): string[] {
	const { actions } = splitActionItems(text);
	if (!actions || noActionItems(actions)) return [];
	return unrunItems(actions).filter(
		(item) =>
			!isYouOnly(item) &&
			!isMoveHereItem(item) &&
			!isArchitectureItem(item) &&
			(allow.merge || !isMergeItem(item)) &&
			!isSendItem(item) &&
			!isForbiddenItem(item),
	);
}

/**
 * What Autopilot answers when a turn stops on action items with nobody there.
 * The items Claude can still move are handed back for it to do or decide, and
 * the ones it left for you alone are questioned - each once (`asked` says which
 * already were): does the job need it, and is there a way around it. Null
 * when nothing is left to send - no items, "none", merges while Autopilot may
 * not merge, architecture decisions, or only items it already questioned.
 */
export function gsdPush(
	text: string,
	allow: GsdAllow = GSD_ALLOW_NOTHING,
	asked: (item: string) => boolean = () => false,
): string | null {
	const open = gsdOpen(text, allow).filter((item) => !asked(item));
	const mine = gsdYouOnly(text, allow).filter((item) => !asked(item));
	if (!open.length && !mine.length) return null;
	return [
		...(open.length
			? [
					"Autopilot: nobody is here to answer, and Odin won't wait on these action items. Do each one yourself now - where it asks me to choose, approve or tell you something, take the answer you'd recommend and go on:",
					...open.map((item) => `- ${item}`),
				]
			: []),
		...(mine.length
			? [
					"Autopilot: you left these for me, and nobody is here. Before one stays open, check that the job really needs it - drop it if not. If it does, try every way around it: a `!local` command Odin runs on my computer, another tool or account you do have, another route to the same result - but never around what your own rules forbid. Leave it for me only when you hit a wall, and then say in one line what you tried:",
					...mine.map((item) => `- ${item}`),
				]
			: []),
		"Then keep working until the job is done.",
	].join("\n");
}

/** Opens a request for an explanation: "explain ...", "what does ...", "walk me through ...". */
const ASKS_TO_EXPLAIN =
	/^(?:(?:please|pls|hey|so|ok(?:ay)?|wait|hmm+)[\s,.!-]+)*(?:explain|describe|clarify|elaborate|walk me through|help me understand|tell me (?:what|why|how|more)|what|why|how come|how (?:does|do|did|is|are|was|were|would|could|can)\b)/i;
/** Says you are lost: "I'm not sure I follow", "I don't get it". */
const SAYS_LOST =
	/\b(?:not sure I (?:follow|understand|get)|(?:don['\u2019]?t|do not) (?:follow|understand|get it)|I['\u2019]?m (?:confused|lost)|what am I (?:seeing|looking at))\b/i;

/**
 * Your own message that only asks something: it ends with a question mark, or
 * asks for an explanation in words (dictated messages often have no "?").
 * The reply to it is an answer, so Autopilot hands none of its action items
 * back - you asked, you did not tell Claude to go on.
 */
export function isOwnQuestion(text: string): boolean {
	if (isGsdMessage(text)) return false;
	const said = text.trim();
	// With a "?" inside, it decides: a question, then an instruction, is a go-ahead.
	if (/[?\uFF1F]/.test(said)) return /[?\uFF1F]$/.test(said);
	return ASKS_TO_EXPLAIN.test(said) || SAYS_LOST.test(said);
}

/**
 * What Odin already told Claude in Autopilot, read back from the messages it
 * sent in the session (`told`): its own memory of them is lost when Odin
 * restarts, the transcript is not, and a forgotten push is sent again.
 */
export const gsdTold = {
	/** An item it already handed back or questioned. */
	item: (told: string[], item: string): boolean =>
		told.some((text) => `${text}\n`.includes(`\n- ${item}\n`)),
	/** A command it already held, by its settings or its reviewer. */
	held: (told: string[], command: string): boolean =>
		told.some((text) => text.includes(`- \`${command}\`: `)),
	/** The message handed back or questioned items: the reply to it settles them. */
	handed: (text: string): boolean =>
		/^(Autopilot|GSD Mode): (nobody is here to answer|you left these for me)/m.test(
			text,
		),
};

/** How the command output Odin sends back in Autopilot ends. */
export const GSD_RAN = "Autopilot ran your commands. Carry on.";

/**
 * A message Odin typed to Claude in Autopilot, not one of yours: every one
 * starts with "Autopilot", or is command output that ends with GSD_RAN. The
 * chat shows it as one quiet line instead of a bubble.
 */
export function isGsdMessage(text: string): boolean {
	const said = text.trim();
	// "GSD Mode" is the old name: messages already in a chat still carry it.
	return (
		/^(Autopilot|GSD Mode)/.test(said) ||
		said.endsWith(GSD_RAN) ||
		said.endsWith(GSD_RAN.replace("Autopilot", "GSD Mode"))
	);
}

/**
 * A teammate's agent's turn Odin typed into the session (talkNote in
 * main/lib/agent-talk/logic.ts): who said it and what, without the reply
 * command and rules Odin adds for Claude. Null for any other message.
 */
export function agentTalkMessage(
	text: string,
): { name: string; conversation: string; said: string } | null {
	const match = text
		.trim()
		.match(
			/^Odin: (.+?)'s agent says \(Agent to agent, conversation ([^)\s]+)\):\n([\s\S]*?)\nReply with:\n/,
		);
	if (!match) return null;
	const [, name, conversation, said] = match;
	return { name, conversation, said: said.trim() };
}

/** How contactNote starts, up to where it tells Claude what to do. */
const CONTACT_NOTE = /^Odin: (this task came from .+? can answer for them\.)/;

/**
 * A note Odin typed into the session about connecting it with a teammate's
 * agent (the CONNECT_NOTE_START notes and contactNote in
 * main/lib/agent-talk), worded for you: without the commands and instructions
 * meant for Claude. Null for any other message.
 */
export function agentConnectMessage(text: string): string | null {
	const note = text.trim();
	const contact = note.match(CONTACT_NOTE)?.[1];
	if (!contact && !note.startsWith(CONNECT_NOTE_START)) return null;
	const [first = "", ...rest] = (
		contact ?? note.slice(CONNECT_NOTE_START.length)
	)
		.replace(/\nTell the user\.\n[\s\S]*$/, "")
		.replace(/\ncurl -sf [\s\S]*$/, "")
		.split("\n");
	// Only Odin's own words are reworded: what follows may be a teammate's.
	const said = first
		.replace(
			/ (Reply with:|Start the conversation now:|You can't answer it:).*$/,
			"",
		)
		.replace(/ \(Agent to agent(, conversation [^)]*)?\)/, "")
		.replace("the user cancelled their yes", "you cancelled your yes")
		.replace("the user", "you");
	return [said.charAt(0).toUpperCase() + said.slice(1), ...rest]
		.join("\n")
		.replace("\nWhat the user wants to know", "\nWhat you want to know");
}

/** Session group notes (shared/session-group.ts), CI wakes (ci-wake.ts), and localRunMessage. */
const ODIN_NOTE =
	/^(?:\[Odin\] |CI (?:failed|is still red) on PR #|I ran this on my computer \(exit code )/;

/**
 * A message you said yourself, not one Odin typed into the session: only
 * yours can ask for or approve an action in Autopilot. The others can carry a
 * teammate's agent's words, another session's reply or a CI log.
 */
export function isOwnMessage(text: string): boolean {
	return (
		!isGsdMessage(text) &&
		!agentTalkMessage(text) &&
		!agentConnectMessage(text) &&
		!ODIN_NOTE.test(text.trim())
	);
}

/**
 * What goes back to Claude once a `!local` command ran on this computer: the
 * command, its output and its exit code, fenced past any backticks inside.
 */
export function localRunMessage(
	command: string,
	result: { exitCode: number; output: string },
): string {
	const body = `$ ${command}\n${result.output || "(no output)"}`;
	const longest = Math.max(
		0,
		...[...body.matchAll(/`+/g)].map((match) => match[0].length),
	);
	const fence = "`".repeat(Math.max(3, longest + 1));
	return `I ran this on my computer (exit code ${result.exitCode}):\n\n${fence}\n${body}\n${fence}`;
}

/** Every `!local` command in the reply `text` ran: one of the messages in `sent` carries its output. */
export function localCommandsRan(text: string, sent: string[]): boolean {
	const commands = bangCommands(text).flatMap(
		(command) => localCommand(command) ?? [],
	);
	return (
		commands.length > 0 &&
		commands.every((command) =>
			sent.some((message) => message.includes(`\n$ ${command}\n`)),
		)
	);
}

/**
 * What each `! command` does, in Claude's words: the line it wrote right above
 * the block ("A read-only preview:"). A block straight after another block has none.
 */
export function bangCommandNotes(text: string): Record<string, string> {
	const notes: Record<string, string> = {};
	for (const { command, index, label } of bangBlocks(text)) {
		const above = text
			.slice(0, index)
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean)
			.at(-1);
		const note =
			above && !above.startsWith("```")
				? above.replace(/^(?:[-*+]|\d+[.)])\s+/, "")
				: label;
		if (note) notes[command] = note;
	}
	return notes;
}

/** A command's note as a button label: its first sentence, as plain text. */
export function commandLabel(note: string): string {
	const plain = note
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/[*`]/g, "")
		// Emphasis underscores only: node_modules keeps its own.
		.replace(/(?<!\w)_+|_+(?!\w)/g, "")
		.trim();
	const sentences = plain.split(/(?<=[.!?])\s/);
	// The sentence that points at the block ("the step below runs ...") over a
	// first sentence of commentary ("That doesn't fully prove the fix").
	const pointer = sentences.find((sentence) => /\bbelow\b/i.test(sentence));
	return (pointer ?? sentences[0] ?? plain).replace(/[.:]+$/, "").trim();
}

const shortPath = (path: string) =>
	path.replace(/\/+$/, "").split("/").at(-1) || path;

/** "16 folders" or the one name: what a command's arguments are, short. */
const things = (args: string[], noun: string) =>
	args.length === 1 ? shortPath(args[0]) : `${args.length} ${noun}`;

/**
 * What a command does, read from the command itself: a Run button's label
 * when Claude wrote no line above its block. Knows the common programs and
 * falls back to "Run <program> <subcommand>", so a label is never the bare
 * command.
 */
export function describeCommand(command: string): string {
	// The step that does the work: not a `cd` before it, nor a filter after.
	const step =
		command
			.split(/&&|\|\||;|\n/)
			.map((part) => part.trim())
			.find((part) => part && !/^cd(\s|$)/.test(part)) ?? command;
	const words = (step.split("|")[0] ?? step)
		.trim()
		.split(/\s+/)
		.filter((word) => !/^\w+=/.test(word) && word !== "sudo");
	const program = shortPath(words[0] ?? "");
	const args = words.slice(1).filter((word) => !word.startsWith("-"));
	const flags = words.slice(1).filter((word) => word.startsWith("-"));
	switch (program) {
		case "rm":
			return `Delete ${things(args, flags.some((f) => /r/i.test(f)) ? "files or folders" : "files")}`;
		case "du":
			return `Show the disk size of ${args.length ? things(args, "folders") : "this folder"}`;
		case "df":
			return "Show the free space left on the disk";
		case "ls":
			return `List ${args.length ? things(args, "folders") : "the files here"}`;
		case "cat":
		case "less":
		case "head":
		case "tail":
			return `Show ${things(args, "files")}`;
		case "mv":
			return `Move ${things(args.slice(0, -1), "files")} to ${shortPath(args.at(-1) ?? "")}`;
		case "cp":
			return `Copy ${things(args.slice(0, -1), "files")} to ${shortPath(args.at(-1) ?? "")}`;
		case "mkdir":
			return `Make the folder ${things(args, "folders")}`;
		case "open":
			return `Open ${args[0] ?? "it"}`;
		case "kill":
		case "pkill":
		case "killall":
			return `Stop the process ${args.join(" ")}`;
		case "curl": {
			const url = args.find((arg) => /^['"]?https?:/.test(arg));
			const host = url?.replace(/^['"]?https?:\/\/([^/'"]+).*$/, "$1");
			return host ? `Call ${host}` : "Make a web request";
		}
	}
	// git push, gh pr merge, aws sso login: the subcommands name the work.
	const sub = args
		.slice(0, program === "aws" || program === "gh" ? 2 : 1)
		.filter((arg) => /^[a-z][\w-]*$/.test(arg));
	return ["Run", program, ...sub].join(" ");
}

/**
 * A reply's `!` commands the phone shows: not `!download`, which puts a file
 * in this computer's Downloads folder, not on the phone, nor `!view` and
 * `!port`, which open on this computer.
 */
export function phoneCommands(text: string): string[] {
	return bangCommands(text).filter(
		(command) =>
			!downloadPath(command) && !viewTarget(command) && !portTarget(command),
	);
}

/**
 * The `!` commands you can run from the phone: those of Claude's latest reply
 * that has any. The phone shows their Run buttons and the Mac runs only these.
 */
export function runnableCommands(
	messages: { role: string; text: string }[],
): string[] {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i];
		if (message.role !== "assistant") continue;
		const commands = phoneCommands(message.text);
		if (commands.length) return commands;
	}
	return [];
}

// Words every item uses; sharing one says nothing about which paragraph it means.
const DETAIL_FILLER = new Set(
	"tell what with whether also your this that them they then when have will should about from into once after before merge check open review approve decide choose pick confirm".split(
		" ",
	),
);

/** An item's or paragraph's telling words; a name with `.`, `-`, `_`, `/` or digits counts twice. */
function detailWords(text: string): Map<string, number> {
	const words = new Map<string, number>();
	const prose = text
		.toLowerCase()
		.replace(/\]\([^)]*\)/g, "]")
		.replace(/https?:\/\/\S+/g, " ");
	for (const word of prose.match(
		/[\p{L}\p{N}][\p{L}\p{N}._/-]*[\p{L}\p{N}]/gu,
	) ?? []) {
		const name = /[._/\d-]/.test(word);
		if ((word.length >= 4 || /^\d{2,}$/.test(word)) && !DETAIL_FILLER.has(word))
			words.set(word, name ? 2 : 1);
	}
	return words;
}

/**
 * The paragraph of the reply that explains an item - one that names it ("item
 * 3 below"), else the one sharing the most of its words, and at least one name
 * or two words. null when none does.
 */
export function itemDetail(
	item: string,
	body: string,
	number?: number,
): string | null {
	const blocks = body.split(/\n\s*\n/);
	const named =
		number !== undefined &&
		blocks.find((block) => new RegExp(`\\bitem ${number}\\b`, "i").test(block));
	if (named) return named.trim();
	const words = detailWords(itemOptions(item).text);
	let best: string | null = null;
	let top = 1;
	for (const block of blocks) {
		let score = 0;
		for (const [word, weight] of detailWords(block))
			if (words.has(word)) score += weight;
		if (score > top) {
			best = block.trim();
			top = score;
		}
	}
	return best;
}

// Words too common in commands or items to tell one item from another.
const COMMON_WORDS = new Set([
	"aws",
	"sudo",
	"bash",
	"curl",
	"echo",
	"http",
	"https",
	"www",
	"com",
	"command",
	"commands",
	"then",
	"with",
	"this",
	"that",
	"from",
	"your",
	"only",
	"true",
	"false",
	"json",
	"text",
	"output",
	"region",
	"profile",
	"run",
	"runs",
	"install",
	"apply",
	"execute",
]);

/** A text's distinctive words: lowercased, link targets dropped, 4+ letters or a 3+ digit number. */
function distinctWords(text: string): string[] {
	return text
		.replace(/\]\([^)]*\)/g, "]")
		.toLowerCase()
		.split(/[^a-z0-9-]+/)
		.flatMap((word) => [word, ...(word.includes("-") ? word.split("-") : [])])
		.filter(
			(word) =>
				(/^\d{3,}$/.test(word) || (word.length >= 4 && /[a-z]/.test(word))) &&
				!COMMON_WORDS.has(word),
		);
}

/**
 * How well an item names a command: its words the command shares, an acronym
 * it writes in capitals (IAM, AWS, SSO) that the command has as a word, plus
 * 2 per `quoted` piece of it. An item that tells you to run something gets 1
 * more once it names the command at all: "Run both IAM checks" beats
 * "Choose a path for prod credentials" for `aws iam ... --profile prod`.
 */
export function commandScore(command: string, item: string): number {
	const words = distinctWords(command);
	const shared = new Set(
		distinctWords(item).filter((word) =>
			words.some((other) => other.startsWith(word) || word.startsWith(other)),
		),
	);
	const commandWords = new Set(command.toLowerCase().split(/[^a-z0-9]+/));
	const acronyms = new Set(
		[...item.matchAll(/\b[A-Z]{2,3}\b/g)]
			.map(([word]) => word.toLowerCase())
			// A shouted word ("NO QR CODE") isn't an acronym: `echo no` had it.
			.filter((word) => commandWords.has(word) && !SHOUTED.has(word)),
	);
	const quoted = [...item.matchAll(/`([^`\n]+)`/g)].filter(([, code]) =>
		command.includes((code ?? "").trim()),
	);
	const runs = RUN_ITEM.test(item.trim());
	// Loose shared words count only for an item that tells you to run
	// something: "Free about 17 GB more [Claude app data]" shared "app" and
	// "data" with a delete under `/System/Volumes/Data` and took the buttons
	// from "Run the three commands above".
	const score = (runs ? shared.size : 0) + acronyms.size + 2 * quoted.length;
	return score > 0 && runs ? score + 1 : score;
}

/** An item that tells you to run something: "Run ...", "Press Run on ...". */
const RUN_ITEM =
	/^(optional:\s*)?((press|click|tap|hit)\s+(run|do it)\b|run|execute|install)\b/i;

/** Two- and three-letter words written in capitals that are words, not acronyms. */
const SHOUTED = new Set(
	"no ok on in to it is or an as at be by do go if me my of so up us we and the not now yes all new".split(
		" ",
	),
);

/** "Press Run on the block above": the reply's own command, whatever it says. */
const POINTS_AT_BLOCK =
	/\b(the|this)\s+(\w+\s+)?(block|command|step)\s+(above|below)\b|\b(above|below)\s+(block|command)\b/i;

/** "the pairing block from earlier": a command from an earlier reply, not this one. */
const POINTS_BACK =
	/\b(from|in)\s+(earlier|before|my\s+(earlier|last|previous)\s+(message|reply))\b/i;

/**
 * The item a reply's `!` command goes under, -1 for the card's foot: the item
 * it was written under (`under[i]` holds item i's own commands), else the item
 * that names it best, else the first item that opens with run, execute or
 * install, else the first that says one of them.
 */
export function commandItem(
	command: string,
	items: string[],
	under: string[][] = [],
): number {
	const own = under.findIndex((commands) => commands.includes(command));
	if (own >= 0) return own;
	const pointing = items.filter((item) => POINTS_AT_BLOCK.test(item));
	if (pointing.length === 1) return items.indexOf(pointing[0] as string);
	let best = -1;
	let bestScore = 0;
	items.forEach((item, index) => {
		// An item sending you to an earlier reply's block doesn't take this one's.
		const score = POINTS_BACK.test(item) ? 0 : commandScore(command, item);
		if (score > bestScore) {
			best = index;
			bestScore = score;
		}
	});
	if (best >= 0) return best;
	// An item that tells you to run something ("Run the reset command...")
	// before one that only mentions it: "comment `terrateam apply`" on an
	// approve item took the button from the run item below it.
	const opens = items.findIndex(
		(item) => RUN_ITEM.test(item.trim()) && !POINTS_BACK.test(item),
	);
	if (opens >= 0) return opens;
	return items.findIndex(
		(item) =>
			/\b(run|execute|install)\b/i.test(item) && !POINTS_BACK.test(item),
	);
}

/**
 * Where a reply's `!` commands go on the phone, as on the board: under[i]
 * holds item i's commands (the item each was written under, else the one
 * that names it best - see commandItem), foot the ones no item claims.
 */
export function placeCommands(
	actions: string,
	commands: string[],
): { under: string[][]; foot: string[] } {
	const entries = actionItemEntries(actions);
	const items = entries.map(({ text }) => text);
	const own = entries.map(({ fences }) => fences.flatMap(bangCommands));
	const under = items.map((): string[] => []);
	const foot: string[] = [];
	for (const command of commands) {
		const home = commandItem(command, items, own);
		if (home >= 0) under[home]?.push(command);
		else foot.push(command);
	}
	return { under, foot };
}

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;

// "Comment `terrateam apply` on PR #12, then merge it" ends in the merge too.
const MOVES_PR_ALONG = /^\W*(merge|review|approve|land|ship)\b|\bthen merge\b/i;

/** The GitHub PR links an item names, each once. */
export function itemPullRequests(item: string): string[] {
	return [...new Set(item.match(PR_URL) ?? [])];
}

/**
 * How an item's PRs ended, when every one of them has: "Merge PR #12" for a PR
 * you merged before the reply was written. Null while any is still open, or
 * its state is not known yet - an unknown PR is never shown as done. Only an
 * item asking you to move the PR along counts: "Revert PR #12" still has work
 * in it after #12 merged.
 */
export function settledItem(
	item: string,
	states: Record<string, { state: string } | null | undefined> | undefined,
): "MERGED" | "CLOSED" | null {
	const urls = itemPullRequests(item);
	if (urls.length === 0 || !states || !MOVES_PR_ALONG.test(item)) return null;
	const ends = urls.map((url) => states[url]?.state);
	if (!ends.every((end) => end === "MERGED" || end === "CLOSED")) return null;
	return ends.includes("MERGED") ? "MERGED" : "CLOSED";
}

/**
 * The reply without the `!` blocks that get a button (`hasButton`), and the
 * label line right above each: the button shows both, so the code is only noise.
 */
export function withoutButtonBlocks(
	text: string,
	hasButton: (command: string) => boolean,
): string {
	return text.replace(
		/(?:^[^\n]*:[ \t]*\n(?:[ \t]*\n)*)?^[ \t]*```(?:[^\n]*\n\s*!([\s\S]*?)|!(\S[^\n]*)\n([\s\S]*?))\n?[ \t]*```/gm,
		(block, inside?: string, onFence?: string, rest?: string) =>
			hasButton((inside ?? `${onFence} ${rest?.trim()}`).trim()) ? "" : block,
	);
}

/** A turn's closing DONE or NEEDS <person> (logic.ts asks agents for it), split off to show as a tag. */
export function splitEnd(text: string): { body: string; end?: string } {
	const m = text.match(/^([\s\S]*?)\s*\b(DONE|NEEDS [^\n]+?)\.?\s*$/);
	return m?.[1] ? { body: m[1].trimEnd(), end: m[2] } : { body: text };
}

/**
 * What the card's "Do all" button tells Claude: your yes to every open item,
 * the "(you only)" ones and what Autopilot held included, and to keep at it
 * until each one worked. Claude's own rules still hold.
 */
export function doAllMessage(
	items: { number: number; text: string }[],
): string {
	return [
		"Approved - do all of these action items for me. I authorize each one, also the ones marked (you only) and any command Autopilot held:",
		...items.map(({ number, text }) => `${number}. ${text}`),
		"Run each command yourself, or write it again in its own `!` or `!local` block so Odin runs it. If a step fails, find out why, fix it and run it again - keep going until every item has worked, then say what each one did. Stop only on a step that truly needs me at the screen (a sign-in, an answer only I know) or that your own rules forbid.",
	].join("\n");
}
