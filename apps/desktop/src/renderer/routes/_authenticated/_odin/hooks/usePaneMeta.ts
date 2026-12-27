import type { Pane } from "shared/tabs-types";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Watch } from "../components/ReplyWatch";

export interface BriefLink {
	url: string;
	/** What you called it when you added it - "deploy thread", "QA sheet". */
	name?: string;
}

/** A note you submitted - a reminder for when the agent finishes. */
export interface BriefTodo {
	text: string;
	done?: boolean;
	/** The agent's action item it was copied from - still "added" once edited. */
	from?: string;
	/** The chat reply it points to (its transcript id): the to-do jumps back to it. */
	reply?: string;
}

/** A reply's to-do text: its first line, as plain text, cut to fit a row. */
export function replyTodoText(markdown: string): string {
	const line =
		markdown
			.split("\n")
			.map((l) => plainText(l.replace(/^\s*(#+|[-*>]|\d+\.)\s+/, "")))
			.find(Boolean) ?? "";
	return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}

/** An action item as plain text: My notes shows no markdown. */
export function plainText(markdown: string): string {
	return markdown
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/(\*\*|__|`)(.+?)\1/g, "$2")
		.trim();
}

export const linkUrl = (link: BriefLink | string) =>
	typeof link === "string" ? link : link.url;

/** The marks you put on a card, which live on its pane. */
type CardMarks = Pick<Pane, "odinStarred" | "odinPriority">;

/**
 * Extra board metadata that isn't part of the tabs store, keyed by paneId and
 * persisted so it survives app restart:
 *  - contact: point-of-contact → the card's colored person chip.
 *  - brief:   what the task is about → shown on card hover (the terminal only
 *             shows the agent's live chatter, not the original ask).
 *  - notes:   whatever you typed into the session brief panel yourself - the
 *             written brief is regenerated from the transcript, so your own
 *             "don't forget X" needs somewhere of its own to live.
 *  - todos:   notes you submitted to a list - "ask it about X once this
 *             lands" - ticked off one at a time.
 *  - links:   resources you attached to the brief yourself (another Slack
 *             thread, a doc) - the brief only finds what the transcript quotes.
 *  - hidden:  resources the transcript surfaced that you don't want on the
 *             brief - kept under its collapsed "Hidden" section, not dropped.
 *  - names:   what you renamed a found link to (url → name), shown instead
 *             of the name the brief guessed from the transcript.
 */
interface KeptBrief {
	notes?: string;
	todos?: BriefTodo[];
	links?: (BriefLink | string)[];
	hidden?: string[];
	names?: Record<string, string>;
	/** Its star and priority: the launch that resumes it puts them back. */
	card?: CardMarks;
	/** Its Ping me watches: off while it is closed, back on when resumed. */
	watches?: Record<string, Watch>;
}

export const usePaneMeta = create<{
	contactByPane: Record<string, string>;
	briefByPane: Record<string, string>;
	notesByPane: Record<string, string>;
	todosByPane: Record<string, BriefTodo[]>;
	/** Plain strings are links saved before they could carry a name. */
	linksByPane: Record<string, (BriefLink | string)[]>;
	/** URLs hidden from the brief, per pane. */
	hiddenByPane: Record<string, string[]>;
	/** Your own names for found links, per pane: url → name. */
	namesByPane: Record<string, Record<string, string>>;
	/** Task title captured at launch - Claude Code's OSC title overwrites the
	 *  pane name/userTitle to "Claude Code", so the board reads this instead. */
	titleByPane: Record<string, string>;
	/** Claude Code session id we assigned at launch (--session-id), so Resume
	 *  can reattach to THIS conversation via --resume instead of guessing with
	 *  --continue (which resumes whatever ran last in the same directory). */
	sessionIdByPane: Record<string, string>;
	/** Notion pageId → paneId, so a task row knows it already has a session
	 *  (and can jump to it) instead of offering to start a second one. */
	paneByPage: Record<string, string>;
	/** What you wrote on a brief whose pane is gone, keyed by its Claude
	 *  session id - Done drops the pane, Task History resumes the
	 *  conversation into a new one, and adoptSession hands this back. */
	keptBySession: Record<string, KeptBrief>;
	setContact: (paneId: string, contact: string) => void;
	setBrief: (paneId: string, brief: string) => void;
	setNotes: (paneId: string, notes: string) => void;
	addTodo: (paneId: string, text: string, reply?: string) => void;
	/** Appends the agent's action items, skipping ones already on the list. */
	addTodos: (paneId: string, texts: string[]) => void;
	/** Done flips its tick; otherwise the to-do is removed. */
	updateTodo: (paneId: string, index: number, done?: boolean) => void;
	/** Empty text keeps the to-do as it was. */
	editTodo: (paneId: string, index: number, text: string) => void;
	/** Drag in My notes: the to-do at `from` moves to `to`. */
	moveTodo: (paneId: string, from: number, to: number) => void;
	addLink: (paneId: string, url: string, name?: string) => void;
	removeLink: (paneId: string, url: string) => void;
	setHidden: (paneId: string, url: string, hidden: boolean) => void;
	/** Empty name drops it, so the brief's own name shows again. */
	setName: (paneId: string, url: string, name: string) => void;
	setTitle: (paneId: string, title: string) => void;
	setSessionId: (paneId: string, sessionId: string) => void;
	setPaneForPage: (pageId: string, paneId: string) => void;
	/** Drop every entry for a pane that no longer exists (board "done" removes
	 *  the pane outright) - otherwise these localStorage maps only ever grow,
	 *  and a stale paneByPage makes a Notion task look like it still has a
	 *  session. */
	forgetPane: (
		paneId: string,
		sessionId?: string | null,
		card?: CardMarks,
		watches?: Record<string, Watch>,
	) => void;
	/** A resumed conversation's new pane takes back what you wrote on it. */
	adoptSession: (paneId: string, sessionId: string) => void;
}>()(
	persist(
		(set) => ({
			contactByPane: {},
			briefByPane: {},
			notesByPane: {},
			todosByPane: {},
			linksByPane: {},
			hiddenByPane: {},
			namesByPane: {},
			titleByPane: {},
			sessionIdByPane: {},
			paneByPage: {},
			keptBySession: {},
			setContact: (paneId, contact) =>
				set((s) => ({
					contactByPane: { ...s.contactByPane, [paneId]: contact },
				})),
			setBrief: (paneId, brief) =>
				set((s) => ({
					briefByPane: { ...s.briefByPane, [paneId]: brief },
				})),
			setNotes: (paneId, notes) =>
				set((s) => {
					// Empty note = no note: keep the map free of "" entries so a
					// cleared box doesn't outlive itself in localStorage.
					if (!notes.trim()) {
						const { [paneId]: _, ...rest } = s.notesByPane;
						return { notesByPane: rest };
					}
					return { notesByPane: { ...s.notesByPane, [paneId]: notes } };
				}),
			addTodo: (paneId, text, reply) =>
				set((s) => {
					if (!text.trim()) return {};
					const have = s.todosByPane[paneId] ?? [];
					// One to-do per reply: saving it again does nothing.
					if (reply && have.some((t) => t.reply === reply)) return {};
					const todos = [
						...have,
						reply ? { text: text.trim(), reply } : { text: text.trim() },
					];
					return { todosByPane: { ...s.todosByPane, [paneId]: todos } };
				}),
			addTodos: (paneId, texts) =>
				set((s) => {
					const todos = s.todosByPane[paneId] ?? [];
					const have = new Set(todos.map((t) => t.from ?? t.text));
					const added = [...new Set(texts.map((t) => t.trim()))]
						.filter((from) => from && !have.has(from))
						.map((from) => ({ text: plainText(from), from }));
					if (!added.length) return {};
					return {
						todosByPane: { ...s.todosByPane, [paneId]: [...todos, ...added] },
					};
				}),
			updateTodo: (paneId, index, done) =>
				set((s) => {
					const todos = (s.todosByPane[paneId] ?? []).flatMap((todo, i) =>
						i !== index
							? [todo]
							: done === undefined
								? []
								: [{ ...todo, done }],
					);
					const { [paneId]: _, ...rest } = s.todosByPane;
					return {
						todosByPane: todos.length ? { ...rest, [paneId]: todos } : rest,
					};
				}),
			editTodo: (paneId, index, text) =>
				set((s) => {
					const todos = s.todosByPane[paneId];
					if (!text.trim() || !todos?.[index]) return {};
					return {
						todosByPane: {
							...s.todosByPane,
							[paneId]: todos.map((todo, i) =>
								i === index ? { ...todo, text: text.trim() } : todo,
							),
						},
					};
				}),
			moveTodo: (paneId, from, to) =>
				set((s) => {
					const todos = s.todosByPane[paneId];
					if (!todos?.[from] || !todos[to] || from === to) return {};
					const moved = [...todos];
					moved.splice(to, 0, ...moved.splice(from, 1));
					return { todosByPane: { ...s.todosByPane, [paneId]: moved } };
				}),
			addLink: (paneId, url, name) =>
				set((s) => {
					// Re-adding a link replaces it, so that's how you rename one.
					const links = (s.linksByPane[paneId] ?? []).filter(
						(l) => linkUrl(l) !== url,
					);
					const link: BriefLink = name ? { url, name } : { url };
					return {
						linksByPane: { ...s.linksByPane, [paneId]: [...links, link] },
					};
				}),
			removeLink: (paneId, url) =>
				set((s) => {
					const links = (s.linksByPane[paneId] ?? []).filter(
						(l) => linkUrl(l) !== url,
					);
					const { [paneId]: _, ...rest } = s.linksByPane;
					// A removed link shouldn't come back hidden if you re-add it.
					const hidden = (s.hiddenByPane[paneId] ?? []).filter(
						(u) => u !== url,
					);
					const { [paneId]: __, ...hiddenRest } = s.hiddenByPane;
					return {
						linksByPane: links.length ? { ...rest, [paneId]: links } : rest,
						hiddenByPane: hidden.length
							? { ...hiddenRest, [paneId]: hidden }
							: hiddenRest,
					};
				}),
			setHidden: (paneId, url, hidden) =>
				set((s) => {
					const urls = (s.hiddenByPane[paneId] ?? []).filter((u) => u !== url);
					if (hidden) urls.push(url);
					const { [paneId]: _, ...rest } = s.hiddenByPane;
					return {
						hiddenByPane: urls.length ? { ...rest, [paneId]: urls } : rest,
					};
				}),
			setName: (paneId, url, name) =>
				set((s) => {
					const { [url]: _, ...names } = s.namesByPane[paneId] ?? {};
					if (name.trim()) names[url] = name.trim();
					const { [paneId]: __, ...rest } = s.namesByPane;
					return {
						namesByPane: Object.keys(names).length
							? { ...rest, [paneId]: names }
							: rest,
					};
				}),
			setTitle: (paneId, title) =>
				set((s) => ({
					titleByPane: { ...s.titleByPane, [paneId]: title },
				})),
			setSessionId: (paneId, sessionId) =>
				set((s) => ({
					sessionIdByPane: { ...s.sessionIdByPane, [paneId]: sessionId },
				})),
			setPaneForPage: (pageId, paneId) =>
				set((s) => ({
					paneByPage: { ...s.paneByPage, [pageId]: paneId },
				})),
			forgetPane: (paneId, sessionId, card, watches) =>
				set((s) => {
					const drop = <T>(map: Record<string, T>) => {
						const { [paneId]: _, ...rest } = map;
						return rest;
					};
					const sid = sessionId ?? s.sessionIdByPane[paneId];
					const kept: KeptBrief = {
						notes: s.notesByPane[paneId],
						todos: s.todosByPane[paneId],
						links: s.linksByPane[paneId],
						hidden: s.hiddenByPane[paneId],
						names: s.namesByPane[paneId],
						card: card?.odinStarred || card?.odinPriority ? card : undefined,
						watches:
							watches && Object.keys(watches).length ? watches : undefined,
					};
					const hasKept =
						kept.notes ||
						kept.todos ||
						kept.links ||
						kept.hidden ||
						kept.names ||
						kept.card ||
						kept.watches;
					return {
						keptBySession:
							sid && hasKept
								? { ...s.keptBySession, [sid]: kept }
								: s.keptBySession,
						contactByPane: drop(s.contactByPane),
						briefByPane: drop(s.briefByPane),
						notesByPane: drop(s.notesByPane),
						todosByPane: drop(s.todosByPane),
						linksByPane: drop(s.linksByPane),
						hiddenByPane: drop(s.hiddenByPane),
						namesByPane: drop(s.namesByPane),
						titleByPane: drop(s.titleByPane),
						sessionIdByPane: drop(s.sessionIdByPane),
						paneByPage: Object.fromEntries(
							Object.entries(s.paneByPage).filter(([, id]) => id !== paneId),
						),
					};
				}),
			adoptSession: (paneId, sessionId) =>
				set((s) => {
					const kept = s.keptBySession[sessionId];
					if (!kept) return {};
					const { [sessionId]: _, ...rest } = s.keptBySession;
					return {
						keptBySession: rest,
						...(kept.notes
							? { notesByPane: { ...s.notesByPane, [paneId]: kept.notes } }
							: {}),
						...(kept.todos
							? { todosByPane: { ...s.todosByPane, [paneId]: kept.todos } }
							: {}),
						...(kept.links
							? { linksByPane: { ...s.linksByPane, [paneId]: kept.links } }
							: {}),
						...(kept.hidden
							? { hiddenByPane: { ...s.hiddenByPane, [paneId]: kept.hidden } }
							: {}),
						...(kept.names
							? { namesByPane: { ...s.namesByPane, [paneId]: kept.names } }
							: {}),
					};
				}),
		}),
		{ name: "odin-pane-meta" },
	),
);
