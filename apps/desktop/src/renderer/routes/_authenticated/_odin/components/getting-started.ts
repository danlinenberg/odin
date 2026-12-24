/**
 * The Get started checklist's rules, apart from its UI so they can be tested.
 *
 * Order is the order a new profile needs them in: accounts first (every feed
 * is empty without one), then a task of your own, then the things you do with
 * tasks - run one, schedule one, clear the backlog.
 */
export const STEPS = [
	"connections",
	"task",
	"session",
	"automation",
	"review",
] as const;
export type StepId = (typeof STEPS)[number];

interface Connection {
	configured: boolean;
	error: string | null;
}

/**
 * A profile nobody has used yet: no account signed in, nothing written down.
 * Only these get the checklist - a profile already in use would get a card
 * full of ticks telling it what it already knows.
 */
export function isFreshProfile(
	connections: Connection[],
	todoCount: number,
): boolean {
	return todoCount === 0 && !connections.some((c) => c.configured);
}

/** What a new user's rail starts with; the rest joins when it has something. */
const QUIET_RAIL = ["/board"];

/**
 * Whether Odin starts small: only for the very first profile, found fresh. A
 * second profile belongs to someone who knows Odin already.
 */
export function startsQuiet(fresh: boolean, knownProfiles: number): boolean {
	return fresh && knownProfiles === 0;
}

/** A rail entry shows once it is in use, and stays from then on. */
export function railShows(
	to: string,
	state: { quiet: boolean; inUse: boolean; opened: string[] },
): boolean {
	return (
		!state.quiet ||
		state.inUse ||
		QUIET_RAIL.includes(to) ||
		state.opened.includes(to)
	);
}

/** The steps the profile's current state already satisfies. */
export function satisfiedSteps(state: {
	connections: Connection[] | undefined;
	todoCount: number;
	sessionCount: number;
	/** Built-ins arrive pre-installed, so only ones you wrote count. */
	ownAutomationCount: number;
	onReview: boolean;
}): StepId[] {
	const met: Record<StepId, boolean> = {
		connections: !!state.connections?.some((c) => c.configured && !c.error),
		task: state.todoCount > 0,
		session: state.sessionCount > 0,
		automation: state.ownAutomationCount > 0,
		review: state.onReview,
	};
	return STEPS.filter((step) => met[step]);
}
