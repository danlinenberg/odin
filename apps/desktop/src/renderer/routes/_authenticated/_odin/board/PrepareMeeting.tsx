import { useState } from "react";
import {
	OdinPromptDialog,
	type PromptImage,
} from "../components/OdinPromptDialog";
import { prepGuidelines } from "./today-side";

/**
 * Prepare on a meeting in Today: what to check before it, and which open
 * sessions to read for context. Starts a session on the meeting that works
 * in the background; See prep on the row opens it.
 */
export function PrepareMeeting({
	title,
	sessions,
	onCancel,
	onStart,
}: {
	title: string;
	/** Your open sessions, to tick as context. */
	sessions: { title: string; sessionId: string }[];
	onCancel: () => void;
	onStart: (
		guidelines: string,
		images: PromptImage[],
		onHost?: boolean,
	) => Promise<void>;
}) {
	const [picked, setPicked] = useState<string[]>([]);
	const [search, setSearch] = useState("");
	const query = search.trim().toLowerCase();
	const shown = query
		? sessions.filter((session) => session.title.toLowerCase().includes(query))
		: sessions;
	return (
		<OdinPromptDialog
			heading={`Prepare: ${title}`}
			note="What should Odin check before this meeting? It gets the agenda and attendees too. Leave it empty for a general prep."
			placeholder="e.g. Where does each open item from last time stand? What should I raise?"
			submitLabel="Prepare"
			wherePicker
			onCancel={onCancel}
			onSubmit={(ask, images, onHost) =>
				onStart(
					prepGuidelines(
						ask,
						sessions.filter((session) => picked.includes(session.sessionId)),
					),
					images,
					onHost,
				)
			}
		>
			{sessions.length > 0 && (
				<details className="mb-2 text-[12px] text-muted-foreground">
					<summary className="cursor-pointer hover:text-foreground">
						Sessions to read for context
						{picked.length > 0 && ` (${picked.length})`}
					</summary>
					<input
						type="search"
						aria-label="Search sessions"
						placeholder="Search sessions"
						value={search}
						onChange={(event) => setSearch(event.target.value)}
						className="mt-1 w-full rounded-md border border-border bg-card px-2 py-1 text-[12px] text-foreground outline-none focus-visible:border-primary"
					/>
					<div className="mt-1 flex max-h-[150px] flex-col gap-1 overflow-y-auto pl-1">
						{shown.length === 0 && <span>No open session matches that</span>}
						{shown.map((session) => (
							<label
								key={session.sessionId}
								className="flex items-center gap-2 text-foreground"
							>
								<input
									type="checkbox"
									checked={picked.includes(session.sessionId)}
									onChange={(event) =>
										setPicked((ids) =>
											event.target.checked
												? [...ids, session.sessionId]
												: ids.filter((id) => id !== session.sessionId),
										)
									}
								/>
								<span className="truncate">{session.title}</span>
							</label>
						))}
					</div>
				</details>
			)}
		</OdinPromptDialog>
	);
}
