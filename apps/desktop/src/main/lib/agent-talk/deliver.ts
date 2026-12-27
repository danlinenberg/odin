/** Types a note into a session of mine. In a file of its own so tests can stand in for it. */
export async function deliver(paneId: string, text: string) {
	const { deliverToSession } = await import("main/lib/phone/router");
	await deliverToSession(paneId, text);
}
