import { useTeammate } from "../components/PersonChip";
import { Face } from "../components/TeammateFaces";
import type { AllItem } from "./all-items";

/**
 * The teammate a task is about, with their picture: who it is from, else who
 * its text names or links (main/lib/task-person.ts).
 */
export function useTaskPerson(item: AllItem) {
	// A task of mine merged with a ticket is from the ticket's reporter.
	const from = [item, ...(item.also ?? [])].find((row) => row.person);
	// Only my own tasks are read for names: a ticket cites many people.
	const teammate = useTeammate(
		from?.person ?? null,
		!from && item.source === "Tasks" ? [item.title, item.body ?? ""] : [],
	);
	return (
		teammate ??
		(from?.person && from.photo
			? { name: from.person, photo: from.photo }
			: null)
	);
}

/** Their picture. The slot stays when there is nobody, so the titles line up. */
export function TaskFace({ item }: { item: AllItem }) {
	const person = useTaskPerson(item);
	return (
		<span className="flex size-[18px] shrink-0" title={person?.name}>
			{person && (
				<>
					<Face
						name={person.name}
						photo={person.photo}
						className="size-[18px]"
					/>
					<span className="sr-only">{person.name}</span>
				</>
			)}
		</span>
	);
}
