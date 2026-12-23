import { cn } from "@odin/ui/utils";
import { useEffect, useRef } from "react";
import { MarkdownRenderer } from "renderer/components/MarkdownRenderer";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { launchRequest } from "../board/launch-request";

// The renderer's headings are sized for a document; inside a chat bubble they
// shout. Unlayered .default-markdown CSS beats utilities, hence the `!`.
export const COMPACT_MARKDOWN =
	"h-auto! overflow-visible! bg-transparent! text-[13px] leading-relaxed text-soft-foreground [&_article]:p-0! [&_h1]:text-[15px]! [&_h2]:text-[14px]! [&_h2]:border-0! [&_h2]:pb-0! [&_h2]:mt-4! [&_h3]:text-[13px]! [&_h3]:mt-3! [&_p:last-child]:mb-0! [&_ul:last-child]:mb-0! [&_ol:last-child]:mb-0! [&_p]:mb-2.5! [&_code]:text-[12px]";

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Highlight every occurrence of any search term (the server tokenises them). */
export function Highlight({ text, terms }: { text: string; terms: string[] }) {
	if (terms.length === 0) return <>{text}</>;
	const pattern = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
	return (
		<>
			{text.split(pattern).map((part, index) =>
				// split() with one capture group puts matches at the odd indices.
				index % 2 === 1 ? (
					<mark
						// biome-ignore lint/suspicious/noArrayIndexKey: split() output is positional
						key={index}
						className="rounded-[3px] bg-primary/30 px-[1px] text-primary"
					>
						{part}
					</mark>
				) : (
					part
				),
			)}
		</>
	);
}

/** The conversation itself, user/assistant turns only - no tool-call noise. */
export function TranscriptView({
	project,
	sessionId,
	terms = [],
}: {
	project?: string;
	sessionId: string;
	terms?: string[];
}) {
	const { data, isLoading, error } =
		electronTrpc.terminal.readClaudeTranscript.useQuery({ project, sessionId });
	const ref = useRef<HTMLDivElement>(null);
	// Open on the latest turn, also from a search: the hits stay highlighted.
	useEffect(() => {
		if (data && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
	}, [data]);

	if (error) {
		return (
			<div className="flex-1 select-text cursor-text px-4 py-3 text-[12px] text-danger">
				{error.message}
			</div>
		);
	}
	return (
		<div
			ref={ref}
			className="min-h-0 flex-1 select-text cursor-text overflow-y-auto px-5 py-4"
		>
			{isLoading && (
				<div className="text-[12px] text-muted-foreground">loading…</div>
			)}
			{data?.messages.length === 0 && (
				<div className="text-[12px] text-muted-foreground">
					No prose turns in this transcript.
				</div>
			)}
			{/* Laid out like the live chat: your messages as violet bubbles on the
			    right, Odin's as prose on the left, one per message. */}
			<div className="mx-auto flex max-w-[820px] flex-col">
				{data?.messages.map((message, index) => {
					const mine = message.role === "user";
					// A launch prompt (task + standing rules) fills the screen: show the ask.
					const text = mine
						? (launchRequest(message.text) ?? message.text)
						: message.text;
					return (
						<div
							key={`${index}-${message.at ?? ""}`}
							className={cn(
								"mb-1 break-words first:mt-0",
								mine
									? "mt-5 ml-auto max-w-[75%] rounded-2xl rounded-br-md border border-primary/30 bg-primary/15 px-4 py-2.5 shadow-sm"
									: "mt-3",
							)}
						>
							{/* Search hits need <mark>s to jump to; otherwise render markdown. */}
							{terms.length > 0 ? (
								<div className="whitespace-pre-wrap text-[13px] leading-relaxed text-soft-foreground">
									<Highlight text={text} terms={terms} />
								</div>
							) : (
								<MarkdownRenderer
									content={text}
									style="default"
									allowHtml={false}
									tagsAsText={mine}
									className={cn(
										COMPACT_MARKDOWN,
										mine &&
											"text-[14px] text-foreground [&_li]:whitespace-pre-wrap [&_p]:whitespace-pre-wrap",
									)}
								/>
							)}
							{message.at && (
								<time
									dateTime={message.at}
									className="mt-1 block text-[11px] text-muted-foreground"
								>
									{new Date(message.at).toLocaleString(undefined, {
										month: "short",
										day: "numeric",
										hour: "2-digit",
										minute: "2-digit",
									})}
								</time>
							)}
						</div>
					);
				})}
			</div>
		</div>
	);
}
