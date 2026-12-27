import { execFile } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	statSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ActiveSession } from "shared/active-sessions";
import {
	backgroundAgentsOnScreen,
	odinScreenStatus,
} from "shared/odin-screen-status";
import type { PaneStatus } from "shared/tabs-types";
import { createPhoneUse } from "../phone-use";
import { doneMarks } from "./inbox";

/**
 * The sessions Odin runs on this host, as the phone server here sees them
 * (phone-host): one tmux session per Claude conversation, `odin-<session id>`
 * (session.ts). Which card on the laptop's board each one is comes from the
 * file the run script leaves in ~/.odin/panes, and the board the laptop last
 * sent (`board.json`) gives each its title and tags.
 */

/** Where the phone server keeps its files; a test points it at a temp dir. */
export const hostPaths = {
	home: homedir(),
	get odin() {
		return join(this.home, ".odin");
	},
	get dir() {
		return join(this.odin, "phone-host");
	},
	/** The phone's photos and files sent with the laptop away, as its own ~/.odin/attachments. */
	get attachments() {
		return join(this.odin, "attachments");
	},
	/** Claude's transcripts, as claude-sessions' projectsRoot on this host. */
	get projects() {
		return join(this.home, ".claude", "projects");
	},
};

/** A card as the laptop's board last showed it, with its Claude session and its profile. */
export type SnapshotCard = ActiveSession & {
	sessionId: string;
	profile?: string;
	/** When the phone last drove it through the laptop (phone-use.ts). */
	phoneAt?: number;
};

/** What the laptop sends: its remote cards on this host, and the host's name. */
export type BoardSnapshot = { host?: string; sessions?: SnapshotCard[] };

export function readSnapshot(): BoardSnapshot {
	try {
		const parsed = JSON.parse(
			readFileSync(join(hostPaths.dir, "board.json"), "utf8"),
		);
		return parsed && typeof parsed === "object" ? parsed : {};
	} catch {
		return {};
	}
}

/**
 * Stars the phone set or took off here with the laptop away, one JSON line
 * each: the board here shows them, and the laptop puts them on its own board
 * at its next sync and clears the file (remote-host/phone-host-sync).
 */
export const STARS_FILE = "stars.jsonl";

export function markStar(paneId: string, starred: boolean): void {
	mkdirSync(hostPaths.dir, { recursive: true, mode: 0o700 });
	appendFileSync(
		join(hostPaths.dir, STARS_FILE),
		`${JSON.stringify({ paneId, starred, at: Date.now() })}\n`,
		{ mode: 0o600 },
	);
}

/** Each star line's session and what it was set to, in order: the last one for a session stands. */
export function parseStars(text: string): Map<string, boolean> {
	const stars = new Map<string, boolean>();
	for (const line of text.split("\n")) {
		try {
			const mark = JSON.parse(line);
			if (typeof mark.paneId === "string" && typeof mark.starred === "boolean")
				stars.set(mark.paneId, mark.starred);
		} catch {}
	}
	return stars;
}

export function starMarks(): Map<string, boolean> {
	try {
		return parseStars(readFileSync(join(hostPaths.dir, STARS_FILE), "utf8"));
	} catch {
		return new Map();
	}
}

/** When the phone last drove each session through this host, by Claude session. */
export const phoneUse = createPhoneUse(() =>
	join(hostPaths.dir, "phone-used.json"),
);

/** tmux session name -> the laptop card's id, from the run scripts' files. */
export function readPaneFiles(): Map<string, string> {
	const dir = join(hostPaths.odin, "panes");
	const out = new Map<string, string>();
	let names: string[] = [];
	try {
		names = readdirSync(dir);
	} catch {
		return out;
	}
	for (const name of names) {
		try {
			const pane = readFileSync(join(dir, name), "utf8").trim();
			if (pane) out.set(name, pane);
		} catch {}
	}
	return out;
}

/** Runs tmux; a test swaps it. */
export const tmux = {
	run: async (args: string[]): Promise<string> =>
		(await promisify(execFile)("tmux", args, { timeout: 10_000 })).stdout,
};

/** What runs on this host; a test swaps it. */
export const procs = {
	/** The pids with a `claude` child: one `ps` for every session. */
	claudeParents: async (): Promise<Set<string>> => {
		const out = await promisify(execFile)(
			"ps",
			["-o", "ppid=", "-C", "claude"],
			{ timeout: 10_000 },
		).then(
			(ran) => ran.stdout,
			// ps exits 1 when no claude runs.
			() => "",
		);
		return new Set(out.split("\n").map((pid) => pid.trim()));
	},
};

/**
 * The live `odin-*` tmux sessions: name, when it started (epoch seconds),
 * and whether its Claude runs. Claude is a child of the pane's run script
 * (session.ts), so tmux names the pane's command `bash` either way.
 */
export async function liveSessions(): Promise<
	{ name: string; sessionId: string; claude: boolean; created: number }[]
> {
	const [out, parents] = await Promise.all([
		tmux
			.run([
				"list-sessions",
				"-F",
				"#{session_name}\t#{pane_pid}\t#{session_created}",
			])
			.catch(() => ""),
		procs.claudeParents(),
	]);
	return out
		.split("\n")
		.map((line) => line.split("\t"))
		.filter(([name]) => name?.startsWith("odin-") && name.length > 5)
		.map(([name = "", pid = "", created = ""]) => ({
			name,
			sessionId: name.slice(5),
			claude: parents.has(pid),
			created: Number(created),
		}));
}

/** The pane's screen, as plain text; "" when tmux can't read it. */
export const readScreen = (name: string) =>
	tmux.run(["capture-pane", "-p", "-t", name]).catch(() => "");

/** A host session as the phone's board row, before its title is known. */
export type HostSession = {
	paneId: string;
	sessionId: string;
	tmux: string;
	claude: boolean;
	card: SnapshotCard | null;
};

/**
 * A session started this long before the laptop sent its board can be
 * missing from it: its card has no Claude session yet.
 */
const NEW_CARD_SECONDS = 600;

/** When the laptop last sent its board (epoch seconds); 0 when it never did. */
export function snapshotSentAt(): number {
	try {
		return statSync(join(hostPaths.dir, "board.json")).mtimeMs / 1000;
	} catch {
		return 0;
	}
}

/**
 * Every Odin session alive in tmux here, with the laptop card it belongs to.
 * Done on the laptop takes the card off its board and leaves the tmux
 * session, so one with no card on the board the laptop sent is listed only
 * when it started after that board: the runner's, or one the laptop started
 * since. A host the laptop never sent a board lists them all. The board's
 * cards with a conversation here but no tmux any more come after, stopped.
 */
export async function hostSessions(): Promise<HostSession[]> {
	const live = await liveSessions();
	const files = readPaneFiles();
	const cards = readSnapshot().sessions;
	const sentAt = snapshotSentAt();
	const rows: HostSession[] = live.flatMap((session) => {
		const card =
			cards?.find((c) => c.sessionId === session.sessionId) ??
			cards?.find((c) => c.paneId === files.get(session.name)) ??
			null;
		if (!card && cards && session.created < sentAt - NEW_CARD_SECONDS)
			return [];
		return {
			paneId: card?.paneId ?? files.get(session.name) ?? session.sessionId,
			sessionId: session.sessionId,
			tmux: session.name,
			claude: session.claude,
			card,
		};
	});
	// A card whose tmux is gone (the host restarted, or Claude ended) still
	// sits on the laptop's board: listed from its conversation here, stopped,
	// so the phone shows what the laptop shows. A reply says to resume it there.
	// Not one the phone marked Done here: that ended its tmux, and the board
	// the laptop last sent still has its card until the laptop takes the Done.
	const listed = new Set(rows.map((row) => row.sessionId));
	for (const mark of doneMarks()) listed.add(mark.sessionId);
	const here = transcriptIds();
	for (const card of cards ?? [])
		if (!listed.has(card.sessionId) && here.has(card.sessionId))
			rows.push({
				paneId: card.paneId,
				sessionId: card.sessionId,
				tmux: `odin-${card.sessionId}`,
				claude: false,
				card,
			});
	return rows;
}

/** The session ids with a conversation on this host. */
function transcriptIds(): Set<string> {
	const ids = new Set<string>();
	let dirs: string[] = [];
	try {
		dirs = readdirSync(hostPaths.projects);
	} catch {
		return ids;
	}
	for (const dir of dirs) {
		try {
			for (const name of readdirSync(join(hostPaths.projects, dir)))
				if (name.endsWith(".jsonl")) ids.add(name.slice(0, -6));
		} catch {}
	}
	return ids;
}

/** The host session the phone names by its laptop card's id (or its session id). */
export async function findSession(paneId: string): Promise<HostSession | null> {
	return (
		(await hostSessions()).find(
			(s) => s.paneId === paneId || s.sessionId === paneId,
		) ?? null
	);
}

/**
 * The turn that ended here since the laptop last sent its board: whether its
 * reply left you open ACTION ITEMS, and when it ended. Null when no turn ended since, so the
 * laptop's last word still stands.
 */
export type EndedTurn = { asks: boolean; at: number } | null;

/**
 * Where the board files it, from its screen: a dialog or a spinner says so
 * plainly. At its prompt, the laptop's last word stands (a question asked in
 * prose looks the same as a finished turn), unless that said Working or a
 * turn ended here after it: then open action items in that reply are Needs
 * you, as on the laptop's board, and none is Final Review.
 * A Claude that isn't running (stopped for being idle) is Idle, unless it
 * was left asking you something: that still needs you, as on the laptop.
 */
export function hostStatus(
	screen: string,
	claude: boolean,
	last: PaneStatus | undefined,
	ended: EndedTurn = null,
): PaneStatus {
	if (!claude)
		return last === "permission" || ended?.asks ? "permission" : "idle";
	const read = odinScreenStatus(screen);
	if (read === "review") {
		if (!ended && last && last !== "working") return last;
		// At its prompt with background agents still out: not done yet.
		if (backgroundAgentsOnScreen(screen)) return "working";
		return ended?.asks ? "permission" : "review";
	}
	return read ?? last ?? "idle";
}

/** A task the laptop sent for the phone to start here (remote-host/away). */
export type AwayTask = {
	id: string;
	title: string;
	started: boolean;
	/** What the task says under its title, when the host's board has it. */
	notes?: string;
};

/** A board row's text without its title on top: what the phone shows under the title. */
export function notesOf(title: string, text = ""): string {
	const [first = "", ...rest] = text.trim().split("\n");
	return (first.trim() === title.trim() ? rest.join("\n") : text).trim();
}

/** What the laptop left here with Tasks with the Mac closed on (remote-host/away). */
export interface AwayList {
	tasks?: { key: string; title: string }[];
	/** Epoch seconds: after it, the host lists and starts nothing. */
	until?: number;
	/** What the host fetches the board with (feeds.ts); absent from older laptops. */
	feeds?: import("./feeds").HostFeeds;
	/** Done on the laptop, so the host's board leaves it out. */
	done?: import("./feeds").HostDone;
	/** My own Tasks on the laptop (not automations), for the host's board. */
	todos?: import("renderer/routes/_authenticated/_odin/hooks/odin-task").OdinTask[];
}

/** The laptop's list, or null when there is none or it expired. */
export function readAway(now = Date.now()): AwayList | null {
	try {
		const away = JSON.parse(
			readFileSync(join(hostPaths.odin, "night", "away.json"), "utf8"),
		) as AwayList;
		return away && now / 1000 < (away.until ?? 0) ? away : null;
	} catch {
		return null;
	}
}

/** Whether the laptop left a list here, expired or not: turning the switch off deletes it. */
export const awayLeft = () =>
	existsSync(join(hostPaths.odin, "night", "away.json"));

/** What the runner started here (its ledger). */
export function ranRows(): {
	key: string;
	sessionId: string;
	title?: string;
}[] {
	try {
		return readFileSync(join(hostPaths.odin, "night", "ran.jsonl"), "utf8")
			.split("\n")
			.flatMap((line) => {
				try {
					return line ? [JSON.parse(line)] : [];
				} catch {
					return [];
				}
			});
	} catch {
		return [];
	}
}

/** The task keys the runner started here. */
export const ranKeys = () => new Set(ranRows().map((row) => row.key));

/**
 * The tasks the laptop left here, then the host's own board rows (feeds.ts),
 * not started yet (the runner's ledger says which were), in that order. None
 * once the list expired: the laptop has been away longer than it covers.
 */
export function awayBacklog(
	now = Date.now(),
	board: { key: string; title: string; text?: string }[] = [],
	/** Put away on the phone here (inbox.ts). */
	done: Iterable<string> = [],
): AwayTask[] {
	const away = readAway(now);
	if (!away) return [];
	const skip = ranKeys();
	for (const key of done) skip.add(key);
	// A task the laptop left has its title alone: its text is on the board's row.
	const texts = new Map(board.map((row) => [row.key, row.text]));
	const rows: AwayTask[] = [];
	for (const task of [...(away.tasks ?? []), ...board]) {
		if (skip.has(task.key)) continue;
		skip.add(task.key);
		const notes = notesOf(task.title, texts.get(task.key));
		rows.push({
			id: task.key,
			title: task.title,
			started: false,
			...(notes && { notes }),
		});
	}
	return rows;
}
