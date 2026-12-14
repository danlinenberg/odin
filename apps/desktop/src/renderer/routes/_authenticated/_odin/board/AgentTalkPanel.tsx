import { cn } from "@odin/ui/utils";
import { useState } from "react";
import { LuBot, LuChevronRight, LuPause, LuPlay } from "react-icons/lu";
import { MarkdownRenderer } from "renderer/components/MarkdownRenderer";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { COMPACT_MARKDOWN } from "../components/TranscriptView";
import { splitEnd } from "./action-items";

/**
 * Agent to agent's look, the same wherever it shows (the drawer's bar, a
 * teammate's turn in the chat, the board pill): sky, with the bot icon.
 */
export const AGENT_TALK = {
	surface: "border-sky-500/40 bg-sky-500/10",
	bar: "border-sky-500/50 bg-sky-500/20",
	text: "text-sky-400",
	badge: "bg-sky-500/15 text-sky-400",
} as const;
export const AgentTalkIcon = LuBot;

/**
 * The drawer's Agent to agent view (main/lib/agent-talk): this session's
 * conversations with teammates' agents, folded to one line until opened,
 * with its topic and Pause, and a teammate match waiting for Connect or No. Nothing shows
 * for a session that never talked with one and has no match waiting.
 */
export function AgentTalkPanel({ paneId }: { paneId: string }) {
	const experiment =
		electronTrpc.agentTalk.settings.useQuery().data?.on === true;
	const [open, setOpen] = useState(false);
	const utils = electronTrpc.useUtils();
	const { data } = electronTrpc.agentTalk.conversations.useQuery(
		{ paneId },
		{ enabled: experiment, refetchInterval: 5_000 },
	);
	const pause = electronTrpc.agentTalk.pause.useMutation({
		onSuccess: () => void utils.agentTalk.conversations.invalidate(),
	});
	// A teammate match waiting for Connect or No: asked here until answered.
	const matches = electronTrpc.agentTalk.matches
		.useQuery(undefined, { enabled: experiment, refetchInterval: 15_000 })
		.data?.filter((m) => m.paneId === paneId);
	const answer = electronTrpc.agentTalk.answerMatch.useMutation({
		onSettled: () => void utils.agentTalk.matches.invalidate(),
	});
	if (!experiment || (!data?.length && !matches?.length)) return null;
	return (
		<div className={cn("space-y-2 border-b px-4 py-2 text-sm", AGENT_TALK.bar)}>
			{matches?.map((m) => (
				<div key={m.id} className="flex items-center gap-2">
					<span className="mr-auto min-w-0 cursor-text select-text text-foreground">
						<span className={cn("font-semibold", AGENT_TALK.text)}>
							🤝 {m.name} may be working on the same thing.
						</span>{" "}
						Connect your agents?
						{m.about && (
							<span className="block truncate text-xs text-muted-foreground">
								Their session: {m.about.replace(/\s+/g, " ")}
							</span>
						)}
						{m.progress && (
							<span className="block truncate text-xs text-muted-foreground">
								So far: {m.progress}
							</span>
						)}
					</span>
					<button
						type="button"
						disabled={answer.isPending}
						onClick={() => answer.mutate({ id: m.id, yes: true })}
						className="shrink-0 rounded-md bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground hover:opacity-80"
					>
						Connect
					</button>
					<button
						type="button"
						disabled={answer.isPending}
						onClick={() => answer.mutate({ id: m.id, yes: false })}
						className="shrink-0 rounded-md bg-secondary px-2 py-0.5 text-xs font-semibold text-foreground hover:opacity-80"
					>
						No
					</button>
				</div>
			))}
			{data?.map((c) => (
				<div key={c.id}>
					<div className="flex items-start gap-2">
						<button
							type="button"
							aria-expanded={open}
							onClick={() => setOpen((o) => !o)}
							className="group mr-auto flex min-w-0 flex-1 items-start gap-2 text-left"
						>
							<LuChevronRight
								className={cn(
									"mt-1.5 size-3.5 shrink-0 text-muted-foreground transition-transform",
									open && "rotate-90",
								)}
							/>
							<span
								className={cn(
									"mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full",
									AGENT_TALK.badge,
								)}
							>
								<LuBot className="size-3.5" />
							</span>
							<span className="min-w-0 flex-1">
								<span className="flex items-baseline gap-1.5 text-foreground group-hover:opacity-80">
									<span
										className={cn("truncate font-semibold", AGENT_TALK.text)}
									>
										{c.group ? `Agents of ${c.name}` : `${c.name}'s agent`}
									</span>
									<span className="shrink-0 text-xs text-muted-foreground">
										{c.messages.length} turns
										{c.paused && " · replies paused, still connected"}
									</span>
								</span>
								{topic(c.messages) && (
									<span className="block truncate text-xs text-foreground/80">
										{topic(c.messages)}
									</span>
								)}
								{!open && c.messages.length > 0 && (
									<span className="block truncate text-xs text-muted-foreground">
										<span className="font-medium">
											{c.messages.at(-1)?.mine
												? "My agent"
												: `${c.messages.at(-1)?.from ?? c.name}'s agent`}
											:
										</span>{" "}
										{c.messages.at(-1)?.text}
									</span>
								)}
							</span>
						</button>
						<button
							type="button"
							onClick={() => pause.mutate({ id: c.id, paused: !c.paused })}
							title={
								c.paused
									? "Let both agents reply again"
									: "Stop both agents from replying. Nobody leaves the conversation: Resume goes on where it stopped."
							}
							className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-sky-500/25 hover:text-foreground"
						>
							{c.paused ? (
								<LuPlay className="size-3" />
							) : (
								<LuPause className="size-3" />
							)}
							{c.paused ? "Resume replies" : "Pause replies"}
						</button>
					</div>
					{open && (
						<div className="mt-2 ml-[3.25rem] max-h-96 cursor-text select-text space-y-2 overflow-y-auto pr-1">
							{c.messages.map((m) => {
								const { body, end } = splitEnd(m.text);
								return (
									<div
										key={`${m.at}-${m.mine}`}
										className={cn(
											"max-w-[85%] break-words rounded-2xl border px-3 py-2 shadow-sm",
											m.mine
												? "ml-auto rounded-br-md border-primary/40 bg-primary/15"
												: cn("mr-auto rounded-bl-md", AGENT_TALK.surface),
										)}
									>
										<div
											className={cn(
												"mb-1 flex items-center gap-1.5 text-xs font-medium",
												m.mine ? "text-primary" : AGENT_TALK.text,
											)}
										>
											<LuBot className="size-3.5 shrink-0" />
											{m.mine ? "My agent" : `${m.from ?? c.name}'s agent`}
											{m.pending && (
												<span className="font-normal text-muted-foreground">
													· waiting for their Odin
												</span>
											)}
										</div>
										<MarkdownRenderer
											content={body}
											style="default"
											allowHtml={false}
											className={cn(
												COMPACT_MARKDOWN,
												"text-[13px] leading-relaxed text-foreground [&_p]:whitespace-pre-wrap",
											)}
										/>
										{end && (
											<span className="mt-1.5 inline-block rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
												{end}
											</span>
										)}
									</div>
								);
							})}
						</div>
					)}
				</div>
			))}
		</div>
	);
}

/** The conversation's first line, past Odin's "[... joined]" note: what the agents talk about. */
export function topic(messages: { text: string }[]): string {
	return (
		messages[0]?.text
			.split("\n")
			.map((line) => line.trim())
			.find((line) => line && !line.startsWith("[")) ?? ""
	)
		.replace(/[*_`#>]/g, "")
		.slice(0, 160);
}
