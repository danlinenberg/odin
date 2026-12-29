import { toast } from "@odin/ui/sonner";
import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";

/** My Connect, No or Ignore things like this to a teammate match. Connect opens the Agent to agent page on it. */
export function useAnswerMatch() {
	const utils = electronTrpc.useUtils();
	const navigate = useNavigate();
	const { mutate, isPending } = electronTrpc.agentTalk.answerMatch.useMutation({
		onSettled: () => void utils.agentTalk.invalidate(),
	});
	const answer = useCallback(
		(id: string, yes: boolean, reason?: string) => {
			mutate({ id, yes, reason });
			if (yes) void navigate({ to: "/agent-talk", search: { match: id } });
		},
		[mutate, navigate],
	);
	const { mutate: mutateIgnore, isPending: ignoring } =
		electronTrpc.agentTalk.ignoreMatch.useMutation({
			onSettled: () => void utils.agentTalk.invalidate(),
			onError: (error) => toast.error(error.message),
		});
	const ignore = useCallback(
		(id: string) => {
			mutateIgnore({ id });
			toast("Odin won't ask about things like this again", {
				description: "Change the list in Agent to agent, under Settings.",
			});
		},
		[mutateIgnore],
	);
	return { answer, ignore, ignoring, busy: isPending || ignoring };
}

/** My Let it in or No to a teammate's question. Let it in opens its conversation. */
export function useAnswerQuestion() {
	const utils = electronTrpc.useUtils();
	const navigate = useNavigate();
	const { mutate, isPending } =
		electronTrpc.agentTalk.answerQuestion.useMutation({
			onSettled: () => void utils.agentTalk.invalidate(),
			onError: (error) => toast.error(error.message),
		});
	const answer = useCallback(
		(id: string, allow: boolean) => {
			mutate({ id, allow });
			if (allow) void navigate({ to: "/agent-talk", search: { open: id } });
		},
		[mutate, navigate],
	);
	return { answer, busy: isPending };
}
