import { toast } from "@odin/ui/sonner";
import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";

/** My Connect or No to a teammate match. Connect opens the Agent to agent page on it. */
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
	return { answer, busy: isPending };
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
