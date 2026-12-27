const REDRAW_MS = 2_000;

export async function lockWhileAnswering(
	answer: () => Promise<unknown>,
	setLocked: (locked: boolean) => void,
	redrawMs = REDRAW_MS,
): Promise<void> {
	setLocked(true);
	const sent = await answer();
	if (sent !== false)
		await new Promise((resolve) => setTimeout(resolve, redrawMs));
	setLocked(false);
}
