import {
	createContext,
	isValidElement,
	type ReactNode,
	useContext,
	useState,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
	isRtlText,
	looksLikeProse,
	markRtlLines,
	PROSE_LANGUAGES,
} from "renderer/components/MarkdownRenderer/components/CodeBlock/prose";
import { rehypeEmoji } from "renderer/lib/emoji";

/**
 * A message as Claude wrote it: bold, lists, code, tables. The desktop's
 * MarkdownRenderer brings its stores and context menu along, so the phone uses
 * the same parser with its own styles (.md in mobile.css).
 */
export function Markdown({ text }: { text: string }) {
	return (
		<div className="md select-text break-words">
			<ReactMarkdown
				remarkPlugins={[[remarkGfm, { singleTilde: false }]]}
				rehypePlugins={[rehypeEmoji]}
				components={{
					a: ({ href, children }) => (
						<a href={href} target="_blank" rel="noreferrer">
							{children}
						</a>
					),
					pre: ({ children }) => {
						const draft = draftText(children);
						return draft === null ? (
							<pre>{children}</pre>
						) : (
							<Draft text={draft} />
						);
					},
				}}
			>
				{text}
			</ReactMarkdown>
		</div>
	);
}

/**
 * The text of a fence that is a draft to paste somewhere, as the desktop's
 * CodeBlock decides it: a `text` fence, or an unlabelled one that reads as prose.
 */
export function draftText(children: ReactNode): string | null {
	if (!isValidElement<{ className?: string; children?: ReactNode }>(children))
		return null;
	const language = /language-(\w+)/.exec(children.props.className ?? "")?.[1];
	const code = String(children.props.children ?? "").replace(/\n$/, "");
	if (language ? PROSE_LANGUAGES.has(language) : looksLikeProse(code))
		return code;
	return null;
}

/** What Tune voice saves: one rule, or the draft with what I would have written. */
export type VoiceChange = { note: string } | { draft: string; rewrite: string };

/**
 * Saves a change to Your voice (the phone router's `voice`): answers the rules
 * it saved, null for a rewrite while Your voice is off. Null here when
 * nothing provides it, and a draft then has Copy alone.
 */
export const SaveVoice = createContext<
	((change: VoiceChange) => Promise<string[] | null>) | null
>(null);

/** What the Tune voice button says once a change is saved, as the desktop's does. */
export function savedLabel(
	change: VoiceChange,
	rules: string[] | null,
): string {
	if ("note" in change) return "Saved to Your voice";
	if (rules === null) return "Turn on Your voice in Settings to learn from it";
	if (rules.length === 0) return "No style change found in your version";
	return `Learned ${rules.length} ${rules.length === 1 ? "rule" : "rules"} from your version`;
}

/**
 * A draft as the desktop shows it: wrapped prose in a card with Copy, not one
 * scrolling line of code. A Hebrew one reads right-to-left. Tune voice beside
 * Copy takes one line on how drafts should sound, or my own version of this
 * one ("Rewrite it"), and saves it to Your voice.
 */
function Draft({ text }: { text: string }) {
	const [copied, setCopied] = useState(false);
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(markRtlLines(text));
			setCopied(true);
			setTimeout(() => setCopied(false), 2000);
		} catch {
			// clipboard unavailable
		}
	};
	const save = useContext(SaveVoice);
	const [mode, setMode] = useState<"closed" | "rule" | "rewrite">("closed");
	const [typed, setTyped] = useState("");
	const [saving, setSaving] = useState(false);
	const [saved, setSaved] = useState<string | null>(null);
	const [failed, setFailed] = useState<string | null>(null);
	const open = (next: "rule" | "rewrite") => {
		setTyped(next === "rewrite" ? text : "");
		setFailed(null);
		setSaved(null);
		setMode(next);
	};
	const submit = async () => {
		const value = typed.trim();
		if (!save || !value || saving) return;
		const change: VoiceChange =
			mode === "rule" ? { note: value } : { draft: text, rewrite: value };
		setSaving(true);
		setFailed(null);
		try {
			setSaved(savedLabel(change, await save(change)));
			setMode("closed");
		} catch (error) {
			// A failed save keeps the form open with what was typed.
			setFailed(
				`Could not save to Your voice: ${error instanceof Error ? error.message : "no answer"}`,
			);
		} finally {
			setSaving(false);
		}
	};
	return (
		<div className="draft" dir={isRtlText(text) ? "rtl" : "ltr"}>
			<div className="draft-text">{text}</div>
			{mode === "closed" ? (
				<div className="draft-actions">
					<button type="button" className="draft-copy" onClick={copy}>
						{copied ? "Copied" : "Copy"}
					</button>
					{save && (
						<button
							type="button"
							className="draft-copy"
							onClick={() => open("rule")}
						>
							{saved ?? "Tune voice"}
						</button>
					)}
				</div>
			) : (
				<form
					className="draft-tune"
					onSubmit={(event) => {
						event.preventDefault();
						void submit();
					}}
				>
					{mode === "rule" ? (
						<input
							// biome-ignore lint/a11y/noAutofocus: opened by a tap on Tune voice
							autoFocus
							dir="auto"
							value={typed}
							onChange={(event) => setTyped(event.target.value)}
							onPaste={(event) => {
								// Several lines are my version of the draft, not a one-line rule.
								const pasted = event.clipboardData.getData("text/plain").trim();
								if (!pasted.includes("\n")) return;
								event.preventDefault();
								open("rewrite");
								setTyped(pasted);
							}}
							placeholder="How should drafts sound? e.g. shorter"
						/>
					) : (
						<textarea
							// biome-ignore lint/a11y/noAutofocus: opened by a tap on Rewrite it
							autoFocus
							dir="auto"
							rows={Math.min(10, Math.max(3, typed.split("\n").length + 1))}
							value={typed}
							onChange={(event) => setTyped(event.target.value)}
							placeholder="What you would have written instead"
						/>
					)}
					{failed && <div className="draft-failed">{failed}</div>}
					<div className="draft-actions">
						<button
							type="submit"
							className="draft-copy draft-save"
							disabled={!typed.trim() || saving}
						>
							{saving
								? mode === "rule"
									? "Saving..."
									: "Learning..."
								: "Save"}
						</button>
						<button
							type="button"
							className="draft-copy"
							onClick={() => open(mode === "rule" ? "rewrite" : "rule")}
						>
							{mode === "rule" ? "Rewrite it" : "Write a rule instead"}
						</button>
						<button
							type="button"
							className="draft-copy"
							onClick={() => setMode("closed")}
						>
							Cancel
						</button>
					</div>
				</form>
			)}
		</div>
	);
}
