import { ShowCode } from "@odin/ui/ai-elements/show-code";
import { Button } from "@odin/ui/button";
import { toast } from "@odin/ui/sonner";
import { mermaid } from "@streamdown/mermaid";
import {
	CheckIcon,
	CopyIcon,
	LanguagesIcon,
	RefreshCwIcon,
	SparklesIcon,
} from "lucide-react";
import {
	createContext,
	type ClipboardEvent as ReactClipboardEvent,
	type ReactNode,
	useContext,
	useEffect,
	useRef,
	useState,
} from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useTheme } from "renderer/stores";
import { draftLanguage } from "shared/message-languages";
import { Streamdown } from "streamdown";
import {
	isRtlText,
	looksLikeProse,
	markRtlLines,
	PROSE_LANGUAGES,
} from "./prose";

const mermaidPlugins = { mermaid };

export { isRtlText, looksLikeProse, markRtlLines };

type TextyOp = { insert: string; attributes?: Record<string, unknown> };

const SLACK_MARKUP =
	/<@([UW][A-Z0-9]+)(?:\|([^>]+))?>|\*([^*\n]+)\*|`([^`\n]+)`/g;

/**
 * The text as Slack's composer delta ("slack/texty"), the clipboard format
 * Slack itself writes on copy and reads on paste. It is the only way a pasted
 * <@U123> lands as a real mention: plain text stays literal. `names` gives
 * the mention its "@Name" label; without one it reads as the bare id.
 */
export function toSlackTexty(
	text: string,
	names: Record<string, string> = {},
): string {
	const ops: TextyOp[] = [];
	// A ``` fence pastes as a Slack code block: Slack's composer won't turn pasted backticks into one.
	const parts = text.split(/^```.*\n([\s\S]*?)\n```[ \t]*(?:\n|$)/m);
	for (const [i, part] of parts.entries()) {
		if (i % 2 === 0) {
			pushInline(ops, part, names);
			continue;
		}
		for (const line of part.split("\n")) {
			if (line) ops.push({ insert: line });
			ops.push({ insert: "\n", attributes: { "code-block": true } });
		}
	}
	ops.push({ insert: "\n" });
	return JSON.stringify({ ops });
}

function pushInline(
	ops: TextyOp[],
	text: string,
	names: Record<string, string>,
): void {
	let last = 0;
	for (const match of text.matchAll(SLACK_MARKUP)) {
		const [whole, userId, label, bold, code] = match;
		if (match.index > last) ops.push({ insert: text.slice(last, match.index) });
		if (userId) {
			const name = `@${label ?? names[userId] ?? userId}`;
			ops.push({
				insert: name,
				attributes: {
					slackmention: {
						id: userId,
						label: name,
						mention: false,
						unverified: false,
					},
				},
			});
		} else if (bold) ops.push({ insert: bold, attributes: { bold: true } });
		else ops.push({ insert: code, attributes: { code: true } });
		last = match.index + whole.length;
	}
	if (last < text.length) ops.push({ insert: text.slice(last) });
}

/** A copy event can carry custom types that another Chromium app (Slack) reads. */
function copyWithSlackTexty(
	text: string,
	names: Record<string, string> | undefined,
): boolean {
	const onCopy = (event: ClipboardEvent) => {
		event.clipboardData?.setData("text/plain", text);
		event.clipboardData?.setData("slack/texty", toSlackTexty(text, names));
		event.preventDefault();
	};
	document.addEventListener("copy", onCopy);
	try {
		return document.execCommand("copy");
	} finally {
		document.removeEventListener("copy", onCopy);
	}
}

/**
 * What a hand-selected copy of a draft puts on the clipboard: the RLM marks
 * Copy adds (without them Slack lays Hebrew lines out left-to-right), and the
 * draft's own text when the whole of it is selected, so its mentions stay real.
 */
export function selectedDraftText(
	selected: string,
	shown: string,
	draft: string,
): string {
	return markRtlLines(selected.trim() === shown.trim() ? draft : selected);
}

function copySelectedDraft(
	event: ReactClipboardEvent<HTMLElement>,
	draft: string,
	names?: Record<string, string>,
): void {
	const selected = window.getSelection()?.toString() ?? "";
	if (!selected) return;
	const text = selectedDraftText(
		selected,
		event.currentTarget.innerText,
		draft,
	);
	event.clipboardData.setData("text/plain", text);
	event.clipboardData.setData("slack/texty", toSlackTexty(text, names));
	event.preventDefault();
}

/**
 * A quote in a reply is usually a draft to paste somewhere (Slack, email, a
 * PR): it gets the paste block's Copy and Tune voice, and a Hebrew one reads
 * right-to-left. Copies the quote's text as it shows.
 */
export function QuoteBlock({ children }: { children?: ReactNode }) {
	const ref = useRef<HTMLQuoteElement>(null);
	const [isCopied, setIsCopied] = useState(false);
	// Read off the rendered text: dir="auto" skips the paragraphs inside,
	// which carry their own dir, and would read the button's "Copy".
	const [rtl, setRtl] = useState(false);
	useEffect(() => {
		setRtl(isRtlText(ref.current?.innerText.slice(0, 200) ?? ""));
	});
	const copy = async () => {
		const text = quoteText(ref.current);
		try {
			const marked = markRtlLines(text);
			if (!copyWithSlackTexty(marked, undefined))
				await navigator.clipboard.writeText(marked);
			setIsCopied(true);
			setTimeout(() => setIsCopied(false), 2000);
		} catch {
			// clipboard unavailable
		}
	};
	return (
		// A Hebrew draft puts its bar on the right and Copy on the left.
		<div
			dir={rtl ? "rtl" : "ltr"}
			className="relative my-4 border-s-4 border-muted-foreground/30 py-1 ps-4 pe-20"
		>
			{/* A draft's line breaks are the message's own: keep them on screen and in Copy. */}
			<blockquote
				ref={ref}
				onCopy={(event) => copySelectedDraft(event, quoteText(ref.current))}
				className="italic [&_p]:whitespace-pre-line"
			>
				{children}
			</blockquote>
			<TuneVoice
				draft={() => quoteText(ref.current)}
				prose={() => proseOf(ref.current)}
				copied={isCopied}
				onCopy={copy}
			/>
			<CopyButton copied={isCopied} onClick={copy} className="end-0 top-0" />
		</div>
	);
}

export function listMarker(
	ordered: boolean,
	position: number,
	depth: number,
): string {
	return `${"   ".repeat(depth)}${ordered ? `${position}.` : "-"} `;
}

function listDepth(item: HTMLElement, root: HTMLElement): number {
	let depth = 0;
	for (
		let node = item.parentElement?.parentElement;
		node && node !== root;
		node = node.parentElement
	)
		if (node.tagName === "OL" || node.tagName === "UL") depth++;
	return depth;
}

function writeListMarkers(root: HTMLElement): void {
	for (const item of root.querySelectorAll("li")) {
		const list = item.parentElement;
		if (!list) continue;
		const ordered = list instanceof HTMLOListElement;
		const firstNumber = ordered ? list.start : 1;
		const position = firstNumber + [...list.children].indexOf(item);
		const lead = item.firstElementChild;
		const target = lead?.tagName === "P" ? lead : item;
		// innerText drops plain spaces at the start of a line, so the indent
		// goes in as no-break spaces and quoteText turns them back.
		target.prepend(
			listMarker(ordered, position, listDepth(item, root)).replace(
				/^ +/,
				(indent) => "\u00a0".repeat(indent.length),
			),
		);
	}
}

function quoteText(quote: HTMLElement | null): string {
	if (!quote) return "";
	const copy = quote.cloneNode(true) as HTMLElement;
	writeListMarkers(copy);
	copy.style.cssText = `position:fixed;left:-10000px;top:0;width:${quote.clientWidth}px`;
	document.body.append(copy);
	const text = copy.innerText
		.replace(/^\u00a0+/gm, (indent) => " ".repeat(indent.length))
		.trim();
	copy.remove();
	return text;
}

/** A quote's text without its code, which innerText would keep without the backticks. */
function proseOf(quote: HTMLElement | null): string {
	const copy = quote?.cloneNode(true) as HTMLElement | undefined;
	for (const code of copy?.querySelectorAll("pre, code") ?? []) code.remove();
	return copy?.textContent ?? "";
}

function CopyButton({
	copied,
	onClick,
	className,
}: {
	copied: boolean;
	onClick: () => void;
	className: string;
}) {
	return (
		<Button
			className={`absolute h-7 gap-1.5 px-2 text-xs ${className}`}
			onClick={onClick}
			size="sm"
			variant="ghost"
		>
			<CopyLabel copied={copied} iconClass="size-3.5" />
		</Button>
	);
}

function CopyLabel({
	copied,
	iconClass,
}: {
	copied: boolean;
	iconClass: string;
}) {
	const Icon = copied ? CheckIcon : CopyIcon;
	return (
		<>
			<Icon className={iconClass} />
			{copied ? "Copied" : "Copy"}
		</>
	);
}

/**
 * Sends a message to the Claude session the draft came from. A chat view of a
 * session provides it, so a tuned draft gets a Regenerate; elsewhere it's null.
 */
export const SendToSession = createContext<((message: string) => void) | null>(
	null,
);

/** Asks Claude to write the draft again, with the voice change it just got. */
export function regenerateMessage(
	draft: string,
	change: { note: string } | { rewrite: string },
): string {
	const why =
		"note" in change
			? `following this correction I just saved to my voice: ${change.note}`
			: `in my voice - I just rewrote it like this, learn from the difference:\n\n${change.rewrite}`;
	return `Regenerate this draft ${why}\n\nThe draft:\n\n${draft}`;
}

/** Asks Claude to write the draft again in another language I write in. */
export function redraftMessage(draft: string, language: string): string {
	return `Redraft this in ${language}: same content, in my voice as I write in ${language}.\n\nThe draft:\n\n${draft}`;
}

/**
 * "Tune voice" under a draft: one line on how it should sound, kept as a
 * correction in Your voice so every later draft follows it. "Rewrite it" takes
 * what I would have written instead, and Your voice learns from the difference.
 * Once saved, Regenerate asks the session for the draft again with that change.
 * `draft` reads the draft's text when the rewrite opens.
 */
function TuneVoice({
	draft,
	prose = draft,
	copied,
	onCopy,
}: {
	draft: () => string;
	prose?: () => string;
	copied: boolean;
	onCopy: () => void;
}) {
	const send = useContext(SendToSession);
	// Read after render: a quote's text isn't in the DOM on its first one.
	const [own, setOwn] = useState<string>();
	useEffect(() => setOwn(draftLanguage(prose())));
	// Only the languages I write in on Slack, and not the one it's already in.
	const languages = electronTrpc.voice.languages.useQuery(undefined, {
		enabled: !!send,
		staleTime: 5 * 60_000,
	}).data;
	const [mode, setMode] = useState<"closed" | "rule" | "rewrite">("closed");
	const [note, setNote] = useState("");
	const [rewrite, setRewrite] = useState("");
	const [saved, setSaved] = useState<string | null>(null);
	// The change just saved, for Regenerate; gone once it's sent.
	const [change, setChange] = useState<
		{ note: string } | { rewrite: string } | null
	>(null);
	const close = (message: string | null) => {
		setNote("");
		setRewrite("");
		setMode("closed");
		setSaved(message);
	};
	// A failed save keeps the form open with what was typed.
	const saveFailed = (error: { message: string }) =>
		toast.error("Could not save to Your voice", {
			description: error.message,
		});
	const addNote = electronTrpc.voice.addNote.useMutation({
		onSuccess: (_, input) => {
			setChange({ note: input.note });
			close("Saved to Your voice");
		},
		onError: saveFailed,
	});
	const learn = electronTrpc.voice.learnFromRewrite.useMutation({
		onSuccess: (notes, input) => {
			if (notes === null) {
				close("Turn on Your voice in Settings to learn from it");
				return;
			}
			setChange({ rewrite: input.rewrite });
			if (notes.length === 0) {
				close("No style change found in your version");
				return;
			}
			toast.success("Saved to Your voice", {
				description: notes.map((note) => `- ${note}`).join("\n"),
			});
			close(
				`Learned ${notes.length} ${notes.length === 1 ? "rule" : "rules"} from your version`,
			);
		},
		onError: saveFailed,
	});
	const openRewrite = () => {
		setRewrite(draft());
		setMode("rewrite");
	};
	const linkClass =
		"flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-accent/60 hover:text-foreground";
	if (mode === "closed")
		return (
			<div className="-ms-1.5 mt-2 flex items-center gap-1">
				<button type="button" onClick={onCopy} className={linkClass}>
					<CopyLabel copied={copied} iconClass="size-3" />
				</button>
				<button
					type="button"
					onClick={() => {
						setSaved(null);
						setChange(null);
						setMode("rule");
					}}
					className={linkClass}
				>
					<SparklesIcon className="size-3" />
					{saved ?? "Tune voice"}
				</button>
				{send && change && (
					<button
						type="button"
						onClick={() => {
							send(regenerateMessage(draft(), change));
							setChange(null);
							setSaved("Regenerating");
						}}
						className={linkClass}
					>
						<RefreshCwIcon className="size-3" />
						Regenerate
					</button>
				)}
				{send &&
					languages &&
					languages.length > 1 &&
					languages
						.filter((language) => own && language !== own)
						.map((language) => (
							<button
								key={language}
								type="button"
								onClick={() => {
									send(redraftMessage(draft(), language));
									setSaved(`Redrafting in ${language}`);
								}}
								className={linkClass}
							>
								<LanguagesIcon className="size-3" />
								In {language}
							</button>
						))}
			</div>
		);
	if (mode === "rewrite")
		return (
			<form
				className="mt-2 flex flex-col gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					if (rewrite.trim())
						learn.mutate({ draft: draft(), rewrite: rewrite.trim() });
				}}
			>
				<textarea
					// biome-ignore lint/a11y/noAutofocus: opened by a click on Rewrite it
					autoFocus
					dir="auto"
					rows={Math.min(12, Math.max(3, rewrite.split("\n").length + 1))}
					value={rewrite}
					onChange={(event) => setRewrite(event.target.value)}
					onKeyDown={(event) => event.key === "Escape" && close(null)}
					placeholder="What you would have written instead"
					className="min-w-0 resize-y rounded border border-border bg-background px-2 py-1 font-sans text-xs not-italic"
				/>
				<div className="flex items-center gap-3">
					<Button
						type="submit"
						size="sm"
						className="h-7 px-2 text-xs"
						disabled={!rewrite.trim() || learn.isPending}
					>
						{learn.isPending ? "Learning..." : "Save"}
					</Button>
					<button
						type="button"
						onClick={() => setMode("rule")}
						className={linkClass}
					>
						Write a rule instead
					</button>
				</div>
			</form>
		);
	return (
		<form
			className="mt-2 flex items-center gap-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (note.trim()) addNote.mutate({ note });
			}}
		>
			<input
				// biome-ignore lint/a11y/noAutofocus: opened by a click on Tune voice
				autoFocus
				dir="auto"
				value={note}
				onChange={(event) => setNote(event.target.value)}
				onPaste={(event) => {
					// Several lines are my version of the draft, not a one-line rule.
					const pasted = event.clipboardData.getData("text/plain").trim();
					if (!pasted.includes("\n")) return;
					event.preventDefault();
					setRewrite(pasted);
					setMode("rewrite");
				}}
				onKeyDown={(event) => event.key === "Escape" && close(null)}
				placeholder="How should drafts sound? e.g. never link a PR unless they approve it"
				className="h-7 min-w-0 flex-1 rounded border border-border bg-background px-2 text-xs"
			/>
			<Button
				type="submit"
				size="sm"
				className="h-7 px-2 text-xs"
				disabled={!note.trim() || addNote.isPending}
			>
				Save
			</Button>
			<button type="button" onClick={openRewrite} className={linkClass}>
				Rewrite it
			</button>
		</form>
	);
}

export function PasteBlock({ text }: { text: string }) {
	const [isCopied, setIsCopied] = useState(false);
	// Looked up on render, not on click: the copy has to run inside the click.
	const ids = [
		...new Set(Array.from(text.matchAll(/<@([UW][A-Z0-9]+)>/g), (m) => m[1])),
	];
	const { data: names } = electronTrpc.slack.userNames.useQuery(
		{ ids },
		{ enabled: ids.length > 0, staleTime: Number.POSITIVE_INFINITY },
	);
	const copy = async () => {
		try {
			const marked = markRtlLines(text);
			if (!copyWithSlackTexty(marked, names))
				await navigator.clipboard.writeText(marked);
			setIsCopied(true);
			setTimeout(() => setIsCopied(false), 2000);
		} catch {
			// clipboard unavailable
		}
	};
	return (
		// A Hebrew draft reads right-to-left, and the bar and Copy flip sides with it.
		<div
			dir={isRtlText(text) ? "rtl" : "ltr"}
			className="group relative my-4 rounded-md border border-border border-s-2 border-s-primary/60 bg-muted/30 py-3 ps-4 pe-20"
		>
			{/* Selectable on its own: a saved Slack draft sits in a tool row, outside any select-text reply. */}
			<div
				onCopy={(event) => copySelectedDraft(event, text, names)}
				className="select-text cursor-text whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-foreground"
			>
				{text.split(/<@([UW][A-Z0-9]+)>/).map((part, i) =>
					i % 2 ? (
						// A mention reads as the person it tags, like Slack shows it.
						// biome-ignore lint/suspicious/noArrayIndexKey: parts of one fixed string, never reordered
						<span className="rounded bg-primary/15 px-0.5 text-primary" key={i}>
							@{names?.[part] ?? part}
						</span>
					) : (
						part
					),
				)}
			</div>
			<TuneVoice draft={() => text} copied={isCopied} onCopy={copy} />
			<CopyButton copied={isCopied} onClick={copy} className="end-2 top-2" />
		</div>
	);
}

interface CodeNode {
	position?: {
		start: { line: number; column: number };
		end: { line: number; column: number };
	};
}

interface CodeBlockProps {
	children?: ReactNode;
	className?: string;
	node?: CodeNode;
}

export function CodeBlock({ children, className, node }: CodeBlockProps) {
	const theme = useTheme();
	const isDark = theme?.type !== "light";

	const match = /language-(\w+)/.exec(className || "");
	const language = match ? match[1] : undefined;
	const codeString = String(children ?? "").replace(/\n$/, "");

	const isInline =
		!language && node?.position?.start.line === node?.position?.end.line;

	if (isInline) {
		return (
			<code className="px-1.5 py-0.5 rounded bg-muted font-mono text-sm">
				{children}
			</code>
		);
	}

	if (language === "mermaid") {
		return (
			<Streamdown
				mode="static"
				plugins={mermaidPlugins}
				mermaid={{ config: { theme: isDark ? "dark" : "default" } }}
			>
				{`\`\`\`mermaid\n${codeString}\n\`\`\``}
			</Streamdown>
		);
	}

	if (language ? PROSE_LANGUAGES.has(language) : looksLikeProse(codeString)) {
		return <PasteBlock text={codeString} />;
	}

	return (
		<ShowCode
			className="my-4"
			// biome-ignore lint/suspicious/noExplicitAny: ShowCode accepts BundledLanguage; language is an untyped string here
			language={language as any}
			code={codeString}
			showLineNumbers
		/>
	);
}
