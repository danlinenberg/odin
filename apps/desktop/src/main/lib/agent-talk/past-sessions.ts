import { askSonnet } from "./overlap";
import { parseRelated, relatedPrompt, summaryOf } from "./overlap-logic";
import { excerpt, type PastSession, wordsPrompt } from "./overview";

/** Search hits Claude picks the related ones from. */
const MAX_HITS = 20;

/**
 * The sessions on this computer a teammate's question is about, closed and
 * finished ones too, with what was said in them on it. Found as Task History
 * finds them, so only in the active profile. Only for a question I let in.
 */
export async function pastSessions(question: string): Promise<PastSession[]> {
	const { historySearch } = await import(
		"lib/trpc/routers/terminal/history-search"
	);
	const { queryTerms, readTranscript } = await import(
		"main/lib/claude-sessions/claude-sessions"
	);
	const terms = queryTerms(await askSonnet(wordsPrompt(question)));
	if (!terms.length) return [];
	const { sessions } = await historySearch({
		query: terms.join(" "),
		limit: MAX_HITS,
	});
	if (!sessions.length) return [];
	const hits = sessions.map((s) => ({
		id: s.sessionId,
		summary: summaryOf(
			s.title,
			[s.prompt?.slice(0, 250), ...s.snippets.map((n) => n.text)].join("\n"),
		),
	}));
	const picked = parseRelated(
		await askSonnet(relatedPrompt(question, hits)),
		hits,
	);
	return Promise.all(
		picked.map(async (sessionId) => {
			const found = sessions.find((s) => s.sessionId === sessionId);
			const { messages } = await readTranscript({ sessionId });
			return {
				title: found?.title ?? "",
				at: found?.updatedAt ?? 0,
				text: excerpt(messages, terms),
			};
		}),
	);
}
