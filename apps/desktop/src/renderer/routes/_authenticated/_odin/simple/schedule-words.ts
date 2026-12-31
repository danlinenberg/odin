import {
	cronOf,
	DEFAULT_SCHEDULE,
	describeCron,
	type Schedule,
} from "shared/cron";

export interface SpokenSchedule {
	cron: string;
	/** The schedule in words, to show back before it is saved. */
	when: string;
	/** What is left of the sentence: the job itself. */
	job: string;
}

const DAY_WORDS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY = "(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:days?)?";
const DAY_LIST = new RegExp(
	`\\b(?:every|each|on)\\s+(${DAY}(?:(?:\\s*,\\s*|\\s+)(?:and\\s+|&\\s*)?${DAY})*)\\b`,
	"i",
);
const CLOCK =
	/\b(?:at|by)\s+(noon|midnight|(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?)(?![\d:])\b/i;
const PART_OF_DAY: Record<string, string> = {
	morning: "09:00",
	afternoon: "14:00",
	evening: "18:00",
	night: "21:00",
};

/** "at 5pm", "at 10:30", "at noon" as HH:MM; null for an hour that isn't one. */
function clockOf(match: RegExpMatchArray): string | null {
	const word = match[1]?.toLowerCase();
	if (word === "noon") return "12:00";
	if (word === "midnight") return "00:00";
	let hour = Number(match[2]);
	const half = match[4]?.toLowerCase();
	if (half && (hour < 1 || hour > 12)) return null;
	if (half) hour = (hour % 12) + (half === "pm" ? 12 : 0);
	return hour > 23
		? null
		: `${String(hour).padStart(2, "0")}:${match[3] ?? "00"}`;
}

/** The patterns that name how often, and what each sets. First match wins. */
const REPEATS: [
	RegExp,
	(match: RegExpMatchArray) => Partial<Schedule> & { part?: string },
][] = [
	[/\bevery\s+(?:15|fifteen)\s+min(?:ute)?s?\b/i, () => ({ repeat: "15m" })],
	[
		/\bevery\s+(?:(?:30|thirty)\s+min(?:ute)?s?|half\s+(?:an\s+)?hour)\b/i,
		() => ({ repeat: "30m" }),
	],
	[/\b(?:every\s+hour|hourly)\b/i, () => ({ repeat: "hourly" })],
	[
		/\b(?:on\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\s+(?:day\s+)?of\s+(?:every|each|the)\s+month\b/i,
		(match) => ({ repeat: "monthly", day: Number(match[1]) }),
	],
	[/\b(?:every\s+month|monthly)\b/i, () => ({ repeat: "monthly" })],
	[
		/\b(?:(?:every|each)\s+(?:week|work(?:ing)?\s*)day|(?:on\s+)?weekdays)\b/i,
		() => ({ weekdays: [1, 2, 3, 4, 5] }),
	],
	[/\b(?:every\s+weekend|(?:on\s+)?weekends)\b/i, () => ({ weekdays: [0, 6] })],
	[
		DAY_LIST,
		(match) => ({
			weekdays: DAY_WORDS.flatMap((word, day) =>
				new RegExp(`\\b${word}`, "i").test(match[1] ?? "") ? [day] : [],
			),
		}),
	],
	[/\b(?:(?:every|each)\s+day|daily)\b/i, () => ({ repeat: "daily" })],
	[
		/\b(?:every|each)\s+(morning|afternoon|evening|night)\b/i,
		(match) => ({ repeat: "daily", part: match[1]?.toLowerCase() }),
	],
];

/**
 * The schedule in a plain sentence, like "Every weekday at 9, sum up my
 * messages". Null when it names no schedule Odin can run, or no job.
 */
export function scheduleFromWords(text: string): SpokenSchedule | null {
	let job = text;
	const take = (pattern: RegExp): RegExpMatchArray | null => {
		const match = job.match(pattern);
		if (match) job = job.replace(match[0], " ");
		return match;
	};

	let said: (Partial<Schedule> & { part?: string }) | null = null;
	for (const [pattern, read] of REPEATS) {
		const match = take(pattern);
		if (!match) continue;
		said = read(match);
		break;
	}
	if (!said) return null;
	const { part, ...picked } = said;
	const schedule: Schedule = { ...DEFAULT_SCHEDULE, ...picked };
	// The schedule picker stops at 28, the last day every month has.
	if (schedule.day < 1 || schedule.day > 28) return null;

	if (["daily", "days", "monthly"].includes(schedule.repeat)) {
		const clock = take(CLOCK);
		const partOfDay =
			part ??
			take(
				/\b(?:in\s+the\s+)?(morning|afternoon|evening|night)\b/i,
			)?.[1]?.toLowerCase();
		const time = clock
			? clockOf(clock)
			: (PART_OF_DAY[partOfDay ?? ""] ?? schedule.time);
		if (!time) return null;
		schedule.time = time;
	}

	job = job
		.replace(/\s+/g, " ")
		.replace(/\s+([,.;:!?])/g, "$1")
		.replace(/^[\s,.;:-]+|[\s,;:-]+$/g, "")
		.replace(/^please\s+/i, "");
	if (!/[\p{L}\p{N}]/u.test(job)) return null;
	const cron = cronOf(schedule);
	return {
		cron,
		when: describeCron(cron),
		job: job.charAt(0).toUpperCase() + job.slice(1),
	};
}
