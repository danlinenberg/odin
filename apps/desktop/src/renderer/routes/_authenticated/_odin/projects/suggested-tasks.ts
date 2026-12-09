import { TICKET, titleWords } from "shared/duplicate-sessions";

/** A task's words, plurals folded: "projects" and "project" are one word. */
function words(text: string): Set<string> {
	return new Set(
		[...titleWords(text)].map((word) =>
			word.length > 3 ? word.replace(/s$/, "") : word,
		),
	);
}

/**
 * The open tasks that look like they belong to a project, best first.
 * `candidates` are the rows in no project yet. A row scores 2 for each word of
 * the project's name in its title or in where it lives (repo, channel), 3 for
 * a ticket key it shares with a task of the project, and 1 for each title
 * word it shares with those tasks - unless that word is all over the list, so
 * it says nothing. It takes a score of 2 to be suggested: one name word, one
 * ticket, or two shared words.
 */
export function suggestedTasks<
	T extends { key: string; title: string; context: string | null },
>(
	name: string,
	inProject: readonly { title: string }[],
	candidates: readonly T[],
	limit = 5,
): T[] {
	const nameWords = words(name);
	const projectWords = new Set<string>();
	const projectTickets = new Set<string>();
	for (const task of inProject) {
		for (const word of words(task.title)) projectWords.add(word);
		for (const ticket of task.title.match(TICKET) ?? [])
			projectTickets.add(ticket);
	}
	const facts = candidates.map((item) => ({
		item,
		words: words(`${item.title} ${item.context ?? ""}`),
	}));
	const rowsWith = new Map<string, number>();
	for (const fact of facts)
		for (const word of fact.words)
			rowsWith.set(word, (rowsWith.get(word) ?? 0) + 1);
	const tooCommon = Math.max(3, candidates.length / 5);
	return facts
		.map(({ item, words }) => {
			let score = 0;
			for (const word of words)
				if (nameWords.has(word)) score += 2;
				else if (
					projectWords.has(word) &&
					(rowsWith.get(word) ?? 0) <= tooCommon
				)
					score += 1;
			for (const ticket of item.title.match(TICKET) ?? [])
				if (projectTickets.has(ticket)) score += 3;
			return { item, score };
		})
		.filter(({ score }) => score >= 2)
		.sort((a, b) => b.score - a.score)
		.slice(0, limit)
		.map(({ item }) => item);
}
