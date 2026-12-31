import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface OffHours {
	enabled: boolean;
	/** "HH:MM", local time. A start after the end wraps past midnight. */
	start: string;
	end: string;
	/** The IANA zone the hours are in ("America/New_York"); empty: this computer's. */
	timeZone?: string;
	/** A ceiling on one night's sessions, so a bad night can't burn the quota. */
	maxSessions: number;
	/** Appended to every Night Agent task's prompt. */
	instructions: string;
	/** Rows you picked for the night, in start order. They run before anything ranked. */
	picked: string[];
	/** Once tonight's picks are started: stop there, or go on with the ranked queue. */
	afterPicks: "stop" | "ranked";
	/** Simple mode turned the night on for its picks: never start anything else. */
	picksOnly?: boolean;
	/** Whether the first-use notice (keeps the computer awake, power only) was shown. */
	introSeen: boolean;
}

/** A session the Night Agent started: what the night ran, and a way back to it. */
export interface NightStart {
	key: string;
	title: string;
	source: string;
	/** The Claude conversation id, so the row can open the session. */
	sessionId?: string;
}

/** One line of what the Night Agent did or why it didn't, for Huginn and you. */
export interface NightLogEntry {
	/** ISO time: when it happened, which for a host's session is when it started there. */
	at: string;
	event: string;
	/** Set on the lines that started a session. */
	started?: NightStart;
	/**
	 * The night this line is about, as the window's start in ms - set on lines
	 * written in the daytime about the coming night (a plan sent to the host).
	 */
	night?: number;
}

/** About a week of nights; the oldest lines drop first. */
const MAX_NIGHT_LOG = 300;

/** A cap on picks, so the saved list stays a few hundred bytes. */
export const MAX_NIGHT_PICKS = 20;

/** The most sessions one night can be allowed to start. */
export const MAX_NIGHT_SESSIONS = 50;

export const DEFAULT_OFF_HOURS: OffHours = {
	enabled: false,
	start: "23:00",
	end: "07:00",
	maxSessions: 8,
	picked: [],
	afterPicks: "stop",
	introSeen: false,
	instructions:
		"This is a Night Agent run: I'm asleep and will read the result in the morning. Get it as far as you can on your own - investigate, find the root cause, and make and verify the change on a branch with a PR open. Don't do anything other people would see before I've looked: no Slack or email messages, no Jira or PR comments, no merging, no deploys. Leave those in ACTION ITEMS.",
};

/**
 * The date and time a clock in `timeZone` shows at `at`. This computer's own
 * clock when the zone is empty or not one the runtime knows.
 */
export function wallClock(at: Date, timeZone?: string) {
	if (timeZone) {
		try {
			const parts = new Intl.DateTimeFormat("en-US", {
				timeZone,
				hourCycle: "h23",
				year: "numeric",
				month: "numeric",
				day: "numeric",
				hour: "numeric",
				minute: "numeric",
			}).formatToParts(at);
			const part = (type: string) =>
				Number(parts.find((p) => p.type === type)?.value);
			return {
				year: part("year"),
				month: part("month") - 1,
				day: part("day"),
				hour: part("hour"),
				minute: part("minute"),
			};
		} catch {
			// An unknown zone: fall through to this computer's clock.
		}
	}
	return {
		year: at.getFullYear(),
		month: at.getMonth(),
		day: at.getDate(),
		hour: at.getHours(),
		minute: at.getMinutes(),
	};
}

/** "America/New_York" as "New York time", for next to an hour; "" for this computer's zone. */
export function zoneSuffix(timeZone?: string): string {
	return timeZone
		? ` ${timeZone.split("/").pop()?.replaceAll("_", " ")} time`
		: "";
}

/**
 * Whether `now` falls in the window - `end` exclusive, wrapping midnight. The
 * hours are read on a clock in `timeZone`, or this computer's without one.
 */
export function inOffHours(
	now: Date,
	start: string,
	end: string,
	timeZone?: string,
): boolean {
	const minutes = (hhmm: string) => {
		const [h = 0, m = 0] = hhmm.split(":").map(Number);
		return h * 60 + m;
	};
	const clock = wallClock(now, timeZone);
	const t = clock.hour * 60 + clock.minute;
	const [s, e] = [minutes(start), minutes(end)];
	return s <= e ? t >= s && t < e : t >= s || t < e;
}

/**
 * The sources Next in line is built from - the only rows the Night Agent can
 * start. An email or ClickUp row picked for tonight would never start.
 */
const NIGHT_SOURCES = new Set(["Tasks", "Slack", "Jira", "GitHub", "Notion"]);

/** Whether the Night Agent can start this row. */
export function canPickForTonight(item: { source: string }): boolean {
	return NIGHT_SOURCES.has(item.source);
}

/** Adds or removes a row from tonight's picks. Adding is refused at the cap. */
export function toggleNightPick(key: string): void {
	const { offHours, setOffHours } = useNextInLinePrompt.getState();
	const picked = offHours.picked;
	if (picked.includes(key)) {
		setOffHours({ picked: picked.filter((pick) => pick !== key) });
	} else if (picked.length < MAX_NIGHT_PICKS) {
		setOffHours({ picked: [...picked, key] });
	}
}

/** Whether the night starts only what you picked, and nothing by itself. */
export const runsOnlyPicks = (
	offHours: OffHours,
	hasOrHadPicks: boolean,
): boolean =>
	!!offHours.picksOnly || (hasOrHadPicks && offHours.afterPicks === "stop");

/**
 * Settings → Backlog's "how to sort it": your own words, handed to the
 * model with every ranking. Empty = the model judges importance by itself.
 *
 * Renderer storage, same reason as launch-limits: the only reader is the
 * board, which sends it along in the ranking call.
 */
export const useNextInLinePrompt = create<{
	prompt: string;
	setPrompt: (prompt: string) => void;
	/** How long past its date a task still pins under Due. */
	pinOverdueDays: number;
	setPinOverdueDays: (days: number) => void;
	/** Night Agent: work through Next in line, one session at a time, overnight. */
	offHours: OffHours;
	setOffHours: (patch: Partial<OffHours>) => void;
	/** Sessions started in the current window - reset once it closes. */
	offHoursStarted: number;
	setOffHoursStarted: (count: number) => void;
	/** Whether this window has started a pick - reset once it closes. */
	offHoursFromPicks: boolean;
	setOffHoursFromPicks: (fromPicks: boolean) => void;
	/**
	 * What each tick decided, newest last. A repeat of the last line isn't
	 * added. `at` backdates a line to when it happened, for a session the host
	 * started while this computer was closed.
	 */
	nightLog: NightLogEntry[];
	logNight: (
		event: string,
		extra?: { started?: NightStart; night?: number; at?: string },
	) => void;
	/** When the runner last ticked, so a gap (Odin shut, computer asleep) shows. */
	nightLastTick: string;
	setNightLastTick: (at: string) => void;
}>()(
	persist(
		(set) => ({
			prompt: "",
			setPrompt: (prompt) => set({ prompt }),
			pinOverdueDays: 30,
			setPinOverdueDays: (pinOverdueDays) => set({ pinOverdueDays }),
			offHours: DEFAULT_OFF_HOURS,
			setOffHours: (patch) =>
				set((state) => ({
					offHours: {
						...state.offHours,
						// Turned on or off by hand, the night is a full one again.
						...("enabled" in patch ? { picksOnly: false } : {}),
						...patch,
					},
				})),
			offHoursStarted: 0,
			setOffHoursStarted: (offHoursStarted) => set({ offHoursStarted }),
			offHoursFromPicks: false,
			setOffHoursFromPicks: (offHoursFromPicks) => set({ offHoursFromPicks }),
			nightLog: [],
			logNight: (event, extra) =>
				set((state) =>
					state.nightLog.at(-1)?.event === event
						? state
						: {
								nightLog: [
									...state.nightLog,
									{
										at: extra?.at ?? new Date().toISOString(),
										event,
										...(extra?.started ? { started: extra.started } : {}),
										...(extra?.night ? { night: extra.night } : {}),
									},
								].slice(-MAX_NIGHT_LOG),
							},
				),
			nightLastTick: "",
			setNightLastTick: (nightLastTick) => set({ nightLastTick }),
		}),
		{
			name: "odin-next-in-line-prompt",
			// A profile saved before Night Agent existed gets the defaults, not undefined.
			merge: (saved, current) => {
				const persisted = saved as Partial<typeof current> | undefined;
				return {
					...current,
					...persisted,
					offHours: {
						...DEFAULT_OFF_HOURS,
						// Already turned on before the notice existed: it was their first time.
						introSeen: !!persisted?.offHours?.enabled,
						...persisted?.offHours,
					},
				};
			},
		},
	),
);
