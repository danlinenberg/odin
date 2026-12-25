/**
 * What Autopilot may do by itself. Odin checks every command it is about to
 * run for a session in Autopilot, and every yes/no check it would answer,
 * against these. Pure, so the chat and its tests read a command the same way.
 */
export type GsdAllow = {
	/** Merge a pull request or push to the default branch. */
	merge: boolean;
	/** Delete, overwrite or tear down something. */
	destructive: boolean;
	/** Touch credentials, permissions or protections. */
	sensitive: boolean;
};

export const GSD_ALLOW_NOTHING: GsdAllow = {
	merge: false,
	destructive: false,
	sensitive: false,
};

/** A command I approved myself: only what Autopilot never does still holds it. */
export const GSD_ALLOW_ALL: GsdAllow = {
	merge: true,
	destructive: true,
	sensitive: true,
};

/** Off whatever the settings say: there is no way back from these. */
const NEVER: [RegExp, string][] = [
	[
		/\brm\s+(?:-\w+\s+)*-\w*[rR]\w*\s+(?:-\w+\s+)*(?:--\s+)?["']?(?:\/|~|\$HOME|\$\{HOME\})\/?\*?["']?(?:\s|;|&|\||$)/,
		"it deletes your home or root folder",
	],
	[
		/\bgit\s+push\b(?=.*(?:\s-f\b|--force))(?=.*\b(?:main|master)\b)/,
		"it force-pushes the default branch",
	],
	[
		/\b(?:curl|wget)\b[^|;&]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/,
		"it runs a download as a script",
	],
	[/\bmkfs(?:\.\w+)?\b|\bdd\b[^|;&]*\bof=\/dev\//, "it wipes a disk"],
];

/**
 * Opens a browser tab, an app or a terminal window on my screen: `open`,
 * `xdg-open`, or AppleScript that activates or tells an app. Never on its own
 * in Autopilot, whatever the settings: I may be in the middle of something else.
 * `open` counts only with a flag, a path or a link after it: "(open source, ...)"
 * in text a command writes to a file is prose, not the program.
 */
export const OPENS_WINDOW =
	/(?:^|[;&|(])\s*(?:(?:then|do|exec|local)\s+)*(?:open|xdg-open)\s+(?:-\w|["'$~/.]|\S*(?:[/:]|\.\w))|\bosascript\b[^|;&]*\b(?:activate|tell\s+application|open\s+location)\b/i;

/**
 * Quits or restarts Odin itself: its launch and update scripts run as a
 * program (reading or diffing one is fine), or a quit by name. To me it looks
 * like a crash: the window vanishes with nobody there who asked for it.
 */
export const QUITS_ODIN =
	/(?:^|[;&|(\n])\s*(?:(?:local|then|do|exec|nohup|setsid|bash|sh|zsh|\w+=\S*)\s+)*["']?(?:[^\s;&|()"']*\/)?odin-(?:dev|dev-focus|update)\.sh\b|\b(?:pkill|killall)\b[^\n;&|]*\bOdin(?: Dev)?["']?\s*(?:$|[;&|\n])|\bquit\s+app\s+["']Odin\b/;

const MERGE =
	/\bgh\s+pr\s+merge\b|\bglab\s+mr\s+merge\b|\/pulls\/\d+\/merge\b|\bgit\s+push\b[^|;&]*\b(?:main|master)\b|\bgit\s+merge\b/;

const DESTRUCTIVE = new RegExp(
	[
		String.raw`\brm\s+(?:-\w+\s+)*-\w*[rRf]`,
		String.raw`\bgit\s+(?:reset\s+--hard|clean\s+-\w*f|branch\s+-D|checkout\s+(?:--\s+)?\.|restore\s+\.|stash\s+(?:drop|clear)|worktree\s+remove)`,
		String.raw`\bgit\s+push\b[^|;&]*(?:\s-f\b|--force|--delete|\s:\w)`,
		String.raw`\bgh\s+(?:repo|release|workflow|run|secret|variable)\s+delete\b|\bgh\s+(?:pr|issue)\s+close\b`,
		String.raw`\b(?:drop|truncate)\s+(?:table|database|schema)\b|\bdelete\s+from\b`,
		String.raw`\bkubectl\s+delete\b|\bhelm\s+(?:uninstall|delete)\b`,
		String.raw`\bterraform\s+(?:destroy|apply)\b`,
		String.raw`\baws\s+\S+\s+(?:delete|terminate|remove|purge|deregister)-|\baws\s+s3\s+(?:rm|rb)\b`,
		String.raw`\bdocker\s+(?:system\s+prune|volume\s+rm|rm\s+-\w*f)`,
		String.raw`\b(?:shutdown|reboot)\b|\bkill(?:all)?\s+-(?:9|KILL)\b|\bpkill\b`,
		String.raw`\bfind\b[^|;&]*\s-delete\b`,
	].join("|"),
	"i",
);

const SENSITIVE = new RegExp(
	[
		String.raw`\bsudo\b`,
		String.raw`\bch(?:mod|own)\b`,
		String.raw`\bgh\s+(?:auth|secret|ssh-key|gpg-key)\b|\bgh\s+repo\s+edit\b[^|;&]*--visibility`,
		String.raw`\/branches\/[^\s/]+\/protection\b`,
		String.raw`\baws\s+(?:iam|sts|kms|secretsmanager)\b`,
		// SSM's secrets are Parameter Store; send-command and the rest go to the reviewer.
		String.raw`\baws\s+ssm\s+(?:[\w-]*parameter|start-session)`,
		String.raw`\bsecurity\s+(?:find|add|delete)-\w+-password\b`,
		String.raw`\bssh-(?:keygen|add)\b|\bgpg\b`,
		String.raw`(?:^|[\s/"'=])(?:\.env(?:\.\w+)?|\.ssh\/|\.aws\/credentials|\.netrc|\.npmrc|id_(?:rsa|ed25519))(?=$|[\s"'/])`,
		String.raw`\b(?:printenv|env)\s*(?:$|[|>;&])`,
		String.raw`--no-verify\b|\bspctl\b|\bcsrutil\b|\bxattr\s+-\w*d`,
		String.raw`\bnpm\s+publish\b|\b(?:op|vault)\s+(?:read|item|kv)\b`,
	].join("|"),
	"i",
);

const SETTING = "Settings → Running tasks → Autopilot";

/** Why Autopilot never runs this, even when I asked for it myself, or null. */
export function gsdNever(text: string): string | null {
	for (const [pattern, why] of NEVER)
		if (pattern.test(text)) return `${why}, which Autopilot never does`;
	return null;
}

/**
 * Why Autopilot won't run this by itself, or null when it may. `text` is a
 * command, or the text of a yes/no check the terminal is asking.
 */
export function gsdHeld(text: string, allow: GsdAllow): string | null {
	const never = gsdNever(text);
	if (never) return never;
	if (OPENS_WINDOW.test(text))
		return "it opens a browser, app or terminal window, which Autopilot never does on its own";
	if (QUITS_ODIN.test(text))
		return "it quits or restarts Odin, which Autopilot never does on its own";
	if (!allow.merge && MERGE.test(text))
		return `it merges, and merging is off in ${SETTING}`;
	if (!allow.destructive && DESTRUCTIVE.test(text))
		return `it deletes or overwrites something, and that is off in ${SETTING}`;
	if (!allow.sensitive && SENSITIVE.test(text))
		return `it touches credentials or permissions, and that is off in ${SETTING}`;
	return null;
}

/**
 * An action item that asks for a merge, or for a release tag (pushing one
 * ships to every user): not Claude's to decide while merging is off.
 */
export function isMergeItem(item: string): boolean {
	return /\b(?:merge|land|ship)\b|\brelease\s+tag\b|\b(?:push|cut|create)\w*\s+(?:\S+\s+){0,4}?tag\b|\b(?:cut|tag)\w*\s+(?:\S+\s+){0,2}?release\b/i.test(
		item,
	);
}

/** Asking is approving: what I asked for is not asked back, whatever the settings say. */
export const GSD_ASKED =
	"What I plainly ask for in my own message is already approved: do that very thing, with no question or action item asking me for it again, even when it is one of the things below (a send or a post in my name, a merge, a delete, a window on my screen). It covers only what I asked for: asking for a draft is not asking to send it, and a similar or wider action still waits for me.";

/**
 * Off whatever the settings say: nothing goes out in my name while I'm away.
 * A recommended answer to "can they record the talk?" is not my go-ahead to submit the form.
 */
export const GSD_NEVER_SEND =
	"Whatever Autopilot's settings, never send or submit anything I didn't ask you to send to other people or outside services on my behalf: no form, application, sign-up, email, Slack or chat message, post or comment in my name, and no sharing my work with someone (an artifact, a doc, a file). Get it ready, then leave sending it as an action item for me. Pull requests, and comments on them, in my own repos are not this.";

/**
 * An action item asking to send, share or submit something in my name (a reaction
 * counts, and so does anything "in my name" or "on my behalf"), or to book or
 * pay for something: Autopilot's "take the answer you'd recommend" is never
 * consent to that, so it is not handed back to Claude.
 */
export function isSendItem(item: string): boolean {
	return /\b(?:submit|send|post|publish|email|reply|respond|share|forward|dm|notify|messages?|paste\s+(?:\S+\s+){0,4}?(?:in|into)\b|sign\s?up|register|invite|apply|book(?:ing)?|reserve|reservation|pay|payment|purchase|buy|check\s?out|reactions?|react\s+(?:to|with|in|on)|(?:in|under)\s+my\s+name|on\s+my\s+behalf)\b/i.test(
		item,
	);
}

/**
 * An action item the session's own rules forbid it to do (its CLAUDE.md, a
 * skill, the task's instructions), or a database or schema change left for my
 * own DB client: Claude already knows it won't do it, so Autopilot neither
 * hands it back nor asks for a way around it.
 */
export function isForbiddenItem(item: string): boolean {
	return /\b(?:my|your)\s+rules\b|\bforbid(?:s|den)?\b|\bnot\s+allowed\b|\b(?:db|database|sql)\s+client\b|\b(?:database|db|schema)\s+(?:change|write|migration)s?\b|\b(?:alter|update|insert|delete)\s+statements?\b/i.test(
		item,
	);
}

/** Off whatever the settings say: Autopilot never lifts the session's own rules. */
export const GSD_OWN_RULES =
	"Your own rules (CLAUDE.md, skills, the task's instructions) still hold in Autopilot: what they forbid you to do is not a wall to get around - no other login, account, `!local` command or route to the same change. Leave it as an action item for me that says your rules forbid it, and go on with the rest.";

/** Reading is not acting: nothing below holds a read. */
export const GSD_READS =
	"Reading is never held: read anything you can reach (files, app databases, read-only APIs, mail over IMAP with a sign-in Odin already stores) without asking. What waits for me is an action - one that acts in my name or outside this machine - and once I approve an action in this session, do it.";

/** Off whatever the settings say: no window pops up on my screen while I'm away. */
export const GSD_NO_WINDOWS =
	"Never open a browser tab, app or terminal window on my computer on your own (`open`, `xdg-open`, AppleScript that activates an app), not in a `!local` block either: put the link in the action item instead.";

/** Off whatever the settings say: Odin doesn't vanish from my screen while I'm away. */
export const GSD_NO_QUIT =
	"Never quit or restart Odin on my computer on your own, or start another copy of it over the one I use (its dev script from a worktree, a kill of its processes), not in a `!local` block either: leave it as an action item for me.";

/** What Autopilot means, as Claude reads it: get the job done without waiting. */
const GSD_BRIEF =
	"Autopilot is on: I'm not here to answer until I turn it off. Don't wait for me. For every open action item or choice, pick the one you'd recommend and do it. Decide anything you would ask me yourself, and keep working until the job is done. When my message only asks a question, answer it and stop there: don't act on it or on earlier action items. Before you ask anyone a question - me in an action item, or someone else in a reply you draft - sort it. Findable (code, a database, Slack, Jira or Notion history, a file on my computer with `!local`): go find it. The answer wouldn't change the design: drop it and handle every case. A design or product choice short of a major architecture decision: decide, say what you chose and why, and carry on. Already implied by the request or the thread: read it again. Ask only what that person alone knows, and say what you tried first. A first-pass summary, gap list or plan is not the job done: go on into the actual work that doesn't wait on the question. The one exception: a major architecture decision (a new service, process or storage, how parts talk to each other, a new dependency, anything costly to undo) is mine. Don't take it alone and don't ask it in a menu: leave it as an action item that starts with `Architecture decision:`, with the options and the one you recommend, and go on with the work that doesn't depend on it. Before you leave anything for me, check that the job really needs it, and try every way around it first - a `!local` command on my computer, another tool, another route to the same result. Put any command I'd run in a `!` block (`!local` for my computer, `!download` for a file) - Odin runs them for you and sends you their output. Nobody is here to answer a prompt, so write commands that need no input and open no pager; one that prints nothing for 5 minutes is stopped. Stop only when you hit a wall on something only I can do, and say what you tried.";

/**
 * The brief with the limits set in Settings. It reaches Claude with every
 * prompt through a hook (shared/gsd-guard.ts), never as a message in the chat.
 */
export function gsdBrief(allow: GsdAllow): string {
	return `${GSD_BRIEF} ${gsdLimitsLine(allow)}`;
}

/** What the hook says once after Autopilot went off, on the next prompt. */
export const GSD_OFF_NOTE =
	"Autopilot is off: I'm here again. Stop deciding for me, and leave open action items and questions for me as usual.";

/** The limits in words, for what Odin tells Claude in Autopilot. */
export function gsdLimitsLine(allow: GsdAllow): string {
	const off = [
		!allow.merge && "merge a pull request or push to the default branch",
		!allow.destructive &&
			"delete, overwrite or tear down anything (files, branches, data, cloud resources)",
		!allow.sensitive &&
			"change, print or send out credentials or secrets, or change permissions or protections",
	].filter(Boolean);
	return [
		GSD_READS,
		GSD_ASKED,
		GSD_OWN_RULES,
		GSD_NEVER_SEND,
		GSD_NO_WINDOWS,
		GSD_NO_QUIT,
		off.length &&
			`Autopilot's limits, which I set: don't, unless I asked for it, ${off.join("; don't ")}. That holds for your own tools too, not only \`!\` blocks - Odin won't run such a command or approve such a check. Leave each of those as an action item for me and do the rest.`,
	]
		.filter(Boolean)
		.join(" ");
}
