import { cn } from "@odin/ui/utils";
import type { ReactNode } from "react";
import { MarkdownRenderer } from "renderer/components/MarkdownRenderer";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { Inline } from "../board/AnswerItem";
import { COMPACT_MARKDOWN } from "../components/TranscriptView";

/**
 * The task explained, from words Odin wrote before you asked: a started task's
 * brief, or what one nobody started asks. Nothing is sent to its session.
 */
export function SumUp({
	sessionId,
	sum,
}: {
	sessionId?: string;
	sum?: string;
}) {
	// The new one takes some 15s after a turn. Until then, the one before it.
	const { data: last } = electronTrpc.terminal.lastClaudeSessionBrief.useQuery(
		{ sessionId: sessionId ?? "" },
		{ enabled: !!sessionId },
	);
	const {
		data: fresh,
		isFetching,
		error,
	} = electronTrpc.terminal.summarizeClaudeSession.useQuery(
		// Settled: these buttons only show once Odin stopped, so its last turn counts.
		{ sessionId: sessionId ?? "", settled: true },
		{ enabled: !!sessionId, retry: false },
	);
	const brief = fresh ?? last;
	const explain = sessionId ? brief?.explain : null;
	// A brief from before explanations, or one whose model left it out.
	const lines = sessionId
		? [
				["Asked", brief?.goal],
				["Done", brief?.done],
				["Still open", brief?.next ?? brief?.status],
			]
		: [
				["Asked", sum],
				["Done", "Nothing yet, nobody started it."],
			];
	const written = lines.filter(([, text]) => text);
	return (
		<section
			aria-label="Summary"
			aria-live="polite"
			className="cursor-text select-text space-y-1 rounded-lg bg-secondary px-3 py-2 text-[13px] leading-relaxed"
		>
			{explain ? (
				<MarkdownRenderer
					content={explain}
					style="default"
					allowHtml={false}
					className={cn(COMPACT_MARKDOWN, "text-[13px] leading-relaxed")}
				/>
			) : (
				written.map(([name, text]) => (
					<p key={name} dir="auto" className="break-words">
						<span className="font-semibold">{name}:</span>{" "}
						<Inline text={text ?? ""} />
					</p>
				))
			)}
			{isFetching ? (
				<Quiet>{written.length ? "Updating…" : "Summing it up…"}</Quiet>
			) : (
				(error || !written.length) && (
					<Quiet>No summary could be written yet.</Quiet>
				)
			)}
		</section>
	);
}

const Quiet = ({ children }: { children: ReactNode }) => (
	<p className="text-muted-foreground">{children}</p>
);
