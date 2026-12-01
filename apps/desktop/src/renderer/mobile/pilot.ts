/** A board session as Auto pilot reads it. */
export interface PilotSession {
	paneId: string;
	column: string;
	starred?: boolean;
	statusAt?: number | null;
	/** A "Ping me" session waiting on someone else. */
	waiting?: boolean;
}

/**
 * Auto pilot's queue: the sessions whose turn is yours. Final Review first
 * (most just need a look and Done, seconds each), then Needs you. Starred
 * first inside each, then the one waiting longest. Skipped ones go last, in
 * the order they were skipped.
 */
export function pilotQueue<T extends PilotSession>(
	sessions: T[],
	skipped: string[] = [],
): T[] {
	const rank = (s: T) => (s.column === "review" ? 0 : 1);
	const skip = (s: T) => skipped.indexOf(s.paneId);
	return sessions
		.filter(
			(s) => (s.column === "review" || s.column === "permission") && !s.waiting,
		)
		.sort(
			(a, b) =>
				skip(a) - skip(b) ||
				rank(a) - rank(b) ||
				Number(!!b.starred) - Number(!!a.starred) ||
				(a.statusAt ?? 0) - (b.statusAt ?? 0),
		);
}
