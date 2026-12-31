/** The first line of a task a teammate's agent put on my list (talkTask in main/lib/agent-talk/logic.ts). */
export const talkTaskStart = (name: string) =>
	`${name}'s Odin session started a conversation with you (Agent to agent):`;

const START =
	/^(.+)'s Odin session started a conversation with you \(Agent to agent\):/;

/** Whose agent a task of mine is a conversation with, from its notes. Null for any other task. */
export const talkTaskWith = (notes: string | null | undefined) =>
	notes?.match(START)?.[1] ?? null;
