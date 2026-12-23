/** The full hours still to come today, local `HH:MM` - what Remind me offers for later today. */
export function hoursLeft(now: number): string[] {
	const next = new Date(now).getHours() + 1;
	return Array.from(
		{ length: 24 - next },
		(_, i) => `${String(next + i).padStart(2, "0")}:00`,
	);
}
