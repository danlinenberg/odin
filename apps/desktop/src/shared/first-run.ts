/**
 * A new user's first run. One pure function decides what to show from what is
 * true on the computer now. Nothing saves a step, so a restart, a sign-out or
 * a new profile lands in the right place by itself.
 */

/** What the main process reads. `null` and "unknown" mean the check gave no answer in time. */
export interface ComputerFacts {
	claude: "signed-in" | "signed-out" | "unknown";
	/** The `claude auth login` under way, or how the last one ended. */
	signIn: { state: "idle" | "waiting" | "failed"; awaitingCode: boolean };
	git: "ready" | "missing" | "unknown";
	/** The home folder, to shorten paths with "~". */
	home: string;
	/** ~/Odin. Made when a task first starts in it, not before. */
	odinFolder: string;
	/** Where sessions start when nothing names a folder. */
	defaultFolder: { path: string; needsGit: boolean } | null;
	/** The checkout with the newest commit, pull or branch switch. */
	project: {
		path: string;
		name: string;
		at: number;
		onGithub: boolean;
	} | null;
	/** The newest Claude Code conversation Odin did not start. */
	conversation: {
		sessionId: string;
		title: string;
		cwd: string;
		at: number;
		needsGit: boolean;
	} | null;
	/** Accounts connected in the active profile. */
	connections: number | null;
	/** This profile ran a session before, on the board or closed since. */
	hasHistory: boolean;
}

/** The computer's facts (null until read), and what the window knows. */
export interface FirstRunFacts {
	computer: ComputerFacts | null;
	/** Sessions on this profile's board. */
	sessions: number;
	/** Tasks and automations of the user's own, without the waiting first task. */
	tasks: number;
	/** A custom Claude command brings its own sign-in, so it counts as signed in. */
	customClaude: boolean;
	/** The first task's session ended before it gave an answer. */
	firstStopped: boolean;
	/** New sessions run on the remote computer. */
	isHostOn: boolean;
}

/** The first task, kept while something it needs is missing. */
export interface FirstTask {
	/** Its row in Tasks. */
	taskId: string;
	/** The folder Odin opens for it. */
	base: string;
	/** The checkout or folder it runs in, when that is not `base`. */
	repo?: string;
	needsGit: boolean;
	/** What it works on is only on this computer, so a remote host cannot run it. */
	onlyHere?: boolean;
	/** The Claude Code conversation it carries on. */
	sessionId?: string;
	/** Its session, once it started, and when. */
	paneId?: string;
	startedAt?: number;
}

/** What a profile keeps between starts. Nothing about position. */
export interface FirstRunSeen {
	/** Past the welcome screen for good. */
	started?: boolean;
	/**
	 * Past the connect step: Slack, GitHub, the remote computer, teammates.
	 * False from the moment a new profile is shown it: nothing starts until then.
	 */
	connected?: boolean;
	first?: FirstTask;
}

export interface FirstOffer
	extends Omit<FirstTask, "taskId" | "paneId" | "startedAt"> {
	id: "conversation" | "changes" | "notes" | "own";
	title: string;
	detail: string;
	/** What the session is told, under the title. */
	brief: string;
}

export type Blocker =
	| "signed-out"
	| "sign-in-failed"
	| "git-missing"
	| "session-stopped";

export interface FirstRunPlan {
	/**
	 * checking: not known yet, show nothing. connect: Slack, the remote
	 * computer and the rest, before a first task. welcome: pick a task. waiting: the
	 * task is kept until its blockers are gone. start: start it now.
	 */
	stage: "checking" | "board" | "connect" | "welcome" | "waiting" | "start";
	/** What stands between the user and a start. Git counts only for a task that needs it. */
	blockers: Blocker[];
	offers: FirstOffer[];
	/** Where a task the user writes would run. */
	own: FirstOffer | null;
}

const DAY = 24 * 60 * 60_000;
/** An older conversation is not something to pick up again. */
const CONVERSATION_DAYS = 14;

export const folderName = (path: string) =>
	path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

export const shortPath = (path: string, home: string) =>
	path === home || path.startsWith(`${home}/`) || path.startsWith(`${home}\\`)
		? `~${path.slice(home.length)}`
		: path;

export function daysAgo(at: number, now: number): string {
	const days = Math.round(
		(new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) /
			DAY,
	);
	return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

function offersFor(facts: ComputerFacts, now: number): FirstOffer[] {
	const { conversation, project, odinFolder } = facts;
	const base = facts.defaultFolder?.path ?? odinFolder;
	const offers: FirstOffer[] = [];
	if (conversation && now - conversation.at < CONVERSATION_DAYS * DAY)
		offers.push({
			id: "conversation",
			title: `Pick up "${conversation.title}"`,
			detail: `Your Claude Code conversation, last used ${daysAgo(conversation.at, now)}, in ${folderName(conversation.cwd)}`,
			brief:
				"Carry on from where this conversation stopped. First say in two or three lines where it stopped and what is left. If the next step is clear, do it. If it is not, ask me one question.",
			base,
			repo: conversation.cwd,
			needsGit: conversation.needsGit || !!facts.defaultFolder?.needsGit,
			sessionId: conversation.sessionId,
			onlyHere: true,
		});
	if (project) {
		const thisWeek = now - project.at < 7 * DAY;
		offers.push({
			id: "changes",
			title: thisWeek
				? `What changed in ${project.name} this week?`
				: `What changed last in ${project.name}?`,
			detail: "Reads your code, changes nothing",
			brief: `Read the ${thisWeek ? "commits of the last 7 days" : "latest commits"} here and tell me what changed: in plain words, grouped by area, the biggest first. Change no files. End by asking which one I want explained in detail.`,
			base,
			repo: project.path,
			needsGit: true,
			onlyHere: !project.onGithub,
		});
	}
	offers.push({
		id: "notes",
		title: "Turn my notes into a plan",
		detail: "Paste them below, or drop a file there",
		brief:
			"Turn my notes into a one-page plan: the tasks, the dates, and the questions still open. Save it as a Markdown file in this folder and show it in your reply. If there are no notes below, ask me to paste them or add a file.",
		base: odinFolder,
		needsGit: false,
	});
	return offers;
}

function ownTask(facts: ComputerFacts): FirstOffer {
	const { defaultFolder, project, odinFolder } = facts;
	// Checkouts right in the home folder have no folder that holds them all.
	const repo = defaultFolder ? undefined : project?.path;
	return {
		id: "own",
		title: "",
		detail: "",
		brief: "",
		base: defaultFolder?.path ?? odinFolder,
		repo,
		needsGit: !!repo || !!defaultFolder?.needsGit,
		onlyHere: !!repo && !project?.onGithub,
	};
}

export function plan(
	facts: FirstRunFacts,
	seen: FirstRunSeen | undefined,
	now: number,
): FirstRunPlan {
	const { computer } = facts;
	const show = (
		stage: FirstRunPlan["stage"],
		blockers: Blocker[] = [],
	): FirstRunPlan => ({
		stage,
		blockers,
		offers: computer && stage === "welcome" ? offersFor(computer, now) : [],
		own: computer && stage === "welcome" ? ownTask(computer) : null,
	});

	if (seen?.started)
		return show("board", facts.firstStopped ? ["session-stopped"] : []);
	if (seen?.connected === false) return show(computer ? "connect" : "checking");
	if (facts.sessions > 0 || facts.tasks > 0) return show("board");
	if (!computer) return show("checking");
	// A start that failed leaves a trace too, and its task still waits here.
	if (computer.hasHistory && !seen?.first) return show("board");
	// Nothing kept for this profile, yet it has an account (or that check gave
	// no answer): it was in use before, and its board stays as it was.
	if (!seen && computer.connections !== 0) return show("board");

	// The remote computer has its own Claude sign-in and Git.
	if (seen?.first && facts.isHostOn && !seen.first.onlyHere)
		return show("start");

	const signedOut = computer.claude === "signed-out" && !facts.customClaude;
	const blockers: Blocker[] = [];
	if (signedOut)
		blockers.push(
			computer.signIn.state === "failed" ? "sign-in-failed" : "signed-out",
		);
	if (computer.git === "missing" && (!seen?.first || seen.first.needsGit))
		blockers.push("git-missing");
	if (!seen?.first)
		return seen?.connected ? show("welcome", blockers) : show("connect");
	return show(blockers.length > 0 ? "waiting" : "start", blockers);
}

/** What the Get started card kept, before the welcome screen replaced it. */
export interface GettingStartedProgress {
	show?: boolean;
	done?: string[];
}

/**
 * The card stayed hidden for a profile already in use, and ticked "task" and
 * "session" once there was one. Either way that profile is past its first run.
 */
export const seenFromGettingStarted = (
	old: GettingStartedProgress,
): FirstRunSeen =>
	!old.show || old.done?.includes("task") || old.done?.includes("session")
		? { started: true }
		: {};
