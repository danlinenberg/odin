import { useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";

/**
 * The drawer's Agent to agent view (main/lib/agent-talk): this session's
 * conversations with teammates' agents, folded to one line until opened,
 * with Pause, and a teammate match waiting for Connect or No. Nothing shows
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
		<div className="border-b border-primary/40 bg-primary/10 px-4 py-2 text-sm">
			{matches?.map((m) => (
				<div key={m.id} className="flex items-center gap-2">
					<span className="mr-auto min-w-0 cursor-text select-text text-foreground">
						<span className="font-semibold text-primary">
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
					<div className="flex items-center gap-2">
						<button
							type="button"
							aria-expanded={open}
							onClick={() => setOpen((o) => !o)}
							className="mr-auto min-w-0 text-left text-foreground hover:opacity-80"
						>
							<span className="font-semibold text-primary">
								{open ? "▾" : "▸"} 💬 Working with {c.group && "the agents of "}
								<span className="underline">{c.name}</span>
								{!c.group && "'s agent"}
							</span>{" "}
							· {c.messages.length} turns{c.paused ? " · paused" : ""}
							{!open && c.messages.length > 0 && (
								<span className="block truncate text-xs text-muted-foreground">
									{c.messages.at(-1)?.mine
										? "This session"
										: `${c.messages.at(-1)?.from ?? c.name}'s agent`}
									: {c.messages.at(-1)?.text}
								</span>
							)}
						</button>
						<button
							type="button"
							onClick={() => pause.mutate({ id: c.id, paused: !c.paused })}
							className="shrink-0 rounded-md bg-secondary px-2 py-0.5 text-xs font-semibold text-foreground hover:opacity-80"
						>
							{c.paused ? "Resume" : "✋ Pause"}
						</button>
					</div>
					{open && (
						<div className="mt-1 max-h-64 cursor-text select-text space-y-1.5 overflow-y-auto">
							{c.messages.map((m) => (
								<div key={`${m.at}-${m.mine}`} className="whitespace-pre-wrap">
									<span className="font-semibold">
										{m.mine ? "This session" : `${m.from ?? c.name}'s agent`}
										{m.pending ? " (waiting for their Odin)" : ""}:
									</span>{" "}
									{m.text}
								</div>
							))}
						</div>
					)}
				</div>
			))}
		</div>
	);
}
