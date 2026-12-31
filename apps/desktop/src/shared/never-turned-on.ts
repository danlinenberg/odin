/**
 * A host Odin connected to by itself whose switch was never on: turning it on
 * gives it its connectors, and off keeps their list. One you turned off has one.
 */
export const neverTurnedOn = (host: { on: boolean; connectors?: unknown }) =>
	!host.on && !host.connectors;
