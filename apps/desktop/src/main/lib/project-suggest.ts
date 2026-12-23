import { haiku, type ModelCall } from "./deliverables";
import { parseRanking } from "./next-in-line-rank";

/**
 * A project page's Suggested, by meaning: a small model reads the project's
 * name, the tasks already in it and the open tasks in no project, and names
 * the ones that are part of this project's work. Words alone miss them: a
 * contract renewal with a cloud vendor shares no word with "Cloud Cost".
 */

export interface SuggestInput {
	name: string;
	/** Titles of the tasks already in the project, open and done. */
	inProject: string[];
	/** The project's "Assign here" rule: which tasks belong, in the user's words. */
	rule?: string;
	/** The open tasks in no project. */
	items: { key: string; title: string; context: string | null }[];
}

const one = (text: string) => text.replace(/\s+/g, " ").slice(0, 160);

export function suggestPrompt({ name, inProject, items, rule }: SuggestInput) {
	const mine = rule?.trim()
		? `\nWhat belongs in it, in my words (this decides, over everything else):\n${rule.trim().slice(0, 1000)}\n`
		: "";
	return `My project is named "${one(name)}".${mine}
Tasks already in it:
${inProject.map((title) => `- ${one(title)}`).join("\n") || "(none yet)"}

Which of the open tasks below are part of this project's work? Go by what each task is about, not by shared words: a task belongs when doing it serves the project's goal. Leave out what is only loosely related. None is a fine answer.
Each line is: number | where | title.
Answer with ONLY a JSON object, no prose: {"order": [line numbers that belong, the surest first]}.

--- OPEN TASKS ---
${items.map((item, i) => `${i + 1} | ${item.context ?? "-"} | ${one(item.title)}`).join("\n")}`;
}

/** The keys of the tasks that belong, surest first. */
export async function relatedTasks(
	input: SuggestInput,
	model: ModelCall = haiku,
): Promise<string[]> {
	if (!input.name.trim() || !input.items.length) return [];
	const reply = await model(suggestPrompt(input));
	return parseRanking(
		reply,
		input.items.map((item) => item.key),
	).keys;
}
