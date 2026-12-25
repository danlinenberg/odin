import type { Pane } from "./tabs-types";

/**
 * A queued Resume, not a queued first launch: the session already has a
 * conversation, so Restart can reopen it. Read the same way the queue runner
 * reads it when it starts the pane.
 */
export function isQueuedResume(
	queued: NonNullable<Pane["odinQueued"]>,
): boolean {
	return queued.remote
		? queued.remote.claudeArgs.startsWith("--resume")
		: / --(resume|continue)\b/.test(queued.command);
}

/**
 * The opening of a Restart that replaces a Resume still waiting in line: what
 * that one was to say comes first. The later Restart alone took its place, and
 * a sign-in's retry or a message of yours was never sent.
 */
export function openingWithQueued(
	queued: NonNullable<Pane["odinQueued"]>,
	prompt: string,
): string {
	const waiting = queued.remote ? queued.remote.prompt : queued.prompt;
	if (!waiting) return prompt;
	return waiting.includes(prompt) ? waiting : `${waiting}\n\n${prompt}`;
}
