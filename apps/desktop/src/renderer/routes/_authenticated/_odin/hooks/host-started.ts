import { electronTrpcClient } from "renderer/lib/trpc-client";
import { useNextInLinePrompt } from "renderer/stores/next-in-line-prompt";
import { threadKeys } from "../board/duplicates";
import { hostRunOn } from "./night-send";

/** The host is asked over SSH; a start never waits on it longer than this. */
const ASK_MS = 10_000;

/**
 * The session the remote host already started on a Slack thread this task
 * text links - its Night Agent picked the message while this computer was
 * away. Asked of the host itself, since such a session is on the board only
 * once the runner adopts it, and a task started the minute this computer
 * wakes is ahead of that. A host that doesn't answer leaves the night log,
 * which keeps the adopted ones.
 */
export async function startedOnHost(
	text: string,
): Promise<{ key: string; title: string } | undefined> {
	if (threadKeys(text).length === 0) return undefined;
	const logged = useNextInLinePrompt
		.getState()
		.nightLog.flatMap((entry) => (entry.started ? [entry.started] : []));
	const onHost = await Promise.race([
		electronTrpcClient.remoteHost.nightStarted
			.query()
			.then((read) => read.started),
		new Promise<never[]>((resolve) => setTimeout(() => resolve([]), ASK_MS)),
	]).catch(() => []);
	return hostRunOn(text, [...onHost, ...logged]);
}
