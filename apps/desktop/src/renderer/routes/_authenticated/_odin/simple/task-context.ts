import type { AllItem } from "../all/all-items";

/** Facts the panel already has a line for, whatever the source calls them. */
const HAS_A_LINE = new Set(["priority", "due", "updated", "from", "posted"]);

/** What the source knows about the task that the panel does not say yet. */
export function shownFacts(
	item: Pick<AllItem, "details" | "person" | "source">,
): [string, string][] {
	return item.details
		.filter(
			([name, value]) =>
				!HAS_A_LINE.has(name.toLowerCase()) &&
				// SourceFacts links each of the other apps' copies.
				!name.startsWith("Also in ") &&
				value !== item.person,
		)
		.map(([name, value]) =>
			// "To do" above it is Odin's own status.
			name === "Status" || name === "Project"
				? [`${item.source} ${name.toLowerCase()}`, value]
				: [name, value],
		);
}

/** The most the brief is written from: `backlogReview.about` takes no more. */
const TEXT_CAP = 12_000;

/** Everything known about the task, for the brief to be written from. */
export function contextText(
	item: Pick<AllItem, "body" | "mention" | "details">,
	messages: { who: string; me: boolean; queued: boolean; text: string }[],
	notes = "",
): string {
	const talk = messages
		.map(
			({ who, me, queued, text }) =>
				`${me ? "ME" : who}${queued ? " [QUEUED]" : ""}: ${text.slice(0, 1500)}`,
		)
		.join("\n");
	return [
		item.details.map(([name, value]) => `${name}: ${value}`).join("\n"),
		notes && `My notes: ${notes}`,
		item.mention && `${item.mention.author ?? "Comment"}: ${item.mention.text}`,
		// The conversation has the message itself in it.
		talk ? `The conversation:\n${talk}` : item.body?.slice(0, 6000),
	]
		.filter(Boolean)
		.join("\n\n")
		.slice(0, TEXT_CAP);
}

/** Shorter than this, the task reads faster than a brief of it. */
const LONG = 400;

export const worthBrief = (text: string, messages: number): boolean =>
	messages > 1 || text.length > LONG;
