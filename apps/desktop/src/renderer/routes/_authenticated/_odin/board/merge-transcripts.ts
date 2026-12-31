import { electronTrpcClient } from "renderer/lib/trpc-client";
import type { MergePart } from "./session-pick";

/**
 * The same parts with each transcript's full path on this computer, which also
 * mirrors the ones of host sessions. A launch copies the files its prompt
 * names to the host it runs on, so the merged session can read them there
 * even when the old sessions ran on other hosts.
 */
export const withTranscripts = (parts: MergePart[]): Promise<MergePart[]> =>
	Promise.all(
		parts.map(async (part) => {
			const { sessionId } = part;
			if (!sessionId) return part;
			const transcript = await electronTrpcClient.terminal.readClaudeTranscript
				.query({ sessionId })
				.then(({ path }) => path)
				.catch(() => undefined);
			return { ...part, transcript };
		}),
	);
