import { useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useAgentTalkEnabled } from "renderer/stores/agent-talk-enabled";

/**
 * The drawer's Agent to agent view (main/lib/agent-talk): this session's
 * conversations with teammates' agents, folded to one line until opened,
 * with Pause. Nothing shows for a session that never talked with one.
 */
export function AgentTalkPanel({ paneId }: { paneId: string }) {
	const experiment = useAgentTalkEnabled((s) => s.enabled);
	const [open, setOpen] = useState(false);
	const utils = electronTrpc.useUtils();
	const { data } = electronTrpc.agentTalk.conversations.useQuery(
		{ paneId },
		{ enabled: experiment, refetchInterval: 5_000 },
	);
	const pause = electronTrpc.agentTalk.pause.useMutation({
		onSuccess: () => void utils.agentTalk.conversations.invalidate(),
	});
	if (!experiment || !data?.length) return null;
	return (
		<div className="border-b border-border px-4 py-1.5 text-xs">
			{data.map((c) => (
				<div key={c.id}>
					<div className="flex items-center gap-2">
						<button
							type="button"
							aria-expanded={open}
							onClick={() => setOpen((o) => !o)}
							className="mr-auto truncate text-left font-semibold text-muted-foreground hover:text-foreground"
						>
							{open ? "▾" : "▸"} Agent to agent · {c.name}'s agent ·{" "}
							{c.messages.length} turns{c.paused ? " · paused" : ""}
						</button>
						<button
							type="button"
							onClick={() => pause.mutate({ id: c.id, paused: !c.paused })}
							className="shrink-0 rounded-md bg-secondary px-2 py-0.5 font-semibold text-muted-foreground hover:text-foreground"
						>
							{c.paused ? "Resume" : "✋ Pause"}
						</button>
					</div>
					{open && (
						<div className="mt-1 max-h-64 cursor-text select-text space-y-1.5 overflow-y-auto">
							{c.messages.map((m) => (
								<div key={`${m.at}-${m.mine}`} className="whitespace-pre-wrap">
									<span className="font-semibold">
										{m.mine ? "This session" : `${c.name}'s agent`}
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
