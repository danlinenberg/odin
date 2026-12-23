import { readOdinConfig } from "../../../lib/trpc/routers/odin-config";
import {
	BROWSER_RULE,
	ODIN_TASK_RULE,
	PR_SCREENSHOT_RULE,
	SCHEDULE_RULE,
	voiceRuleWith,
} from "../../../shared/constants";
import { PR_COMMAND, type RuleHooks } from "../../../shared/odin-rules";
import { tmuxSession } from "../../../shared/remote-reconnect";
import {
	SLACK_ALLOW_RULES,
	SLACK_DENY_RULES,
	SLACK_SEND_HOOK_COMMAND,
	SLACK_SEND_HOOK_MARKER,
	SLACK_SEND_HOOK_MATCHER,
} from "../agent-setup/slack-tools";
import {
	SECRET_SCRUB_SCRIPT,
	SECRET_SCRUB_SCRIPT_NAME,
} from "../session-secrets/scrub";
import { anySessionMaySendSlack } from "../slack-send-panes";
import { HOST_PORT_SH } from "./host-service";
import { LOCAL_ENV_SCRIPT } from "./local-credentials";

export { tmuxSession };

/**
 * The scripts a session on a remote host runs. A pane on the laptop runs the
 * remote-shell helper, which opens two SSH channels over SSM:
 *
 * 1. `stashScript`, with no terminal: the user's tokens arrive on its stdin and
 *    land in a 0600 file under /dev/shm (memory). They are never typed into a
 *    terminal (it would echo them) or put on a command line (`ps` shows those).
 * 2. `attachScript`, in a terminal: reattaches to the session's tmux session,
 *    or starts one that reads and deletes the tokens, clones the repo if the
 *    host has none, and runs Claude. tmux keeps it running with the laptop shut.
 */

export interface RemoteSessionSpec {
	instanceId: string;
	/** The host's name in Odin, shown to the user instead of the id. */
	name?: string | null;
	profile?: string | null;
	region?: string | null;
	/** Set for a host reached over SSH (SshHost). */
	address?: string | null;
	port?: number | null;
	user: string;
	/** The Odin pane; its tmux session is `odin-<pane>`. */
	pane: string;
	/** Where the host keeps its clones, e.g. ~/repos. */
	reposRoot: string;
	/** The repo's folder name under reposRoot; null starts in reposRoot. */
	repoName: string | null;
	/** https clone URL, used when the host has no clone yet. */
	cloneUrl: string | null;
	/** Claude's arguments without the prompt, already shell-quoted. */
	claudeArgs: string;
	/** The opening prompt, sent as base64 so no quoting can break it. */
	prompt: string | null;
	/** Odin's pane on the laptop, so the session's calls to Odin name it. */
	odinPane?: string | null;
	/** Laptop files the prompt names, copied to the host before Claude starts. */
	files?: RemoteFile[];
	/**
	 * What the rule hooks print (ruleHooks), or null. Claude takes one
	 * --settings and the host's hooks hold it, so the rules go to files the
	 * host's own hooks print: every rule on each prompt, the PR rules after
	 * a PR command.
	 */
	rules?: RuleHooks | null;
	/**
	 * The SessionStart hook's answer: the host note the launch prompt carries
	 * (hostNote). The host's SessionStart hook prints it on a resume, /clear
	 * and a compaction, so the rules outlive the first prompt.
	 */
	startNote?: string | null;
	/** End the session's tmux session first, so Claude starts over (Restart). */
	fresh?: boolean;
	/**
	 * The GitHub account the session signs in as (github-on-host). Its token
	 * is never in the session: git and gh ask the host service for the current
	 * one at each use, by this login.
	 */
	githubLogin?: string | null;
	/**
	 * A reconnect, set by the helper to when it started (ms): the prompt goes
	 * in only when the conversation has not taken it since then.
	 */
	since?: number;
}

/**
 * The spec a pane's helper reattaches with once its connection dropped. Claude
 * keeps working in tmux on the host meanwhile; if tmux is gone by then, the
 * conversation resumes instead of starting over. The prompt stays: the first
 * try may have ended before Claude took it (a reply that resumed a session
 * went missing this way), and the host drops it when the conversation
 * already holds it. Never fresh: that was the first try's job.
 */
export function reconnectSpec(
	spec: RemoteSessionSpec,
	startedAt: number,
): RemoteSessionSpec {
	return {
		...spec,
		claudeArgs: `--resume ${spec.pane}`,
		fresh: false,
		since: startedAt,
	};
}

export interface RemoteFile {
	local: string;
	/** Relative to the host user's home, where SFTP starts. */
	remote: string;
}

/**
 * This Odin user's Linux user on the host: odin- and their GitHub login (or
 * this computer's user name), so users sharing an instance never share a
 * home, a Claude sign-in or tokens.
 */
export const linuxUserName = (name: string) =>
	`odin-${
		name
			.toLowerCase()
			.replace(/[^a-z0-9_-]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 27) || "user"
	}`;

/** The host user's home, for absolute paths Claude's file tools accept. */
export const hostHome = (user: string) =>
	user === "root" ? "/root" : `/home/${user}`;

/** The session's own worktree and branch, named after its conversation. */
export const sessionBranch = (pane: string) => `odin/${pane.slice(0, 8)}`;
export const worktreeDir = (pane: string) => `odin-${pane.slice(0, 8)}`;
/**
 * The git config key, in the session's repo on the host, that keeps the name
 * its agent gave the branch: Done removes the worktree, and a Resume gets it
 * back on that branch rather than on a new placeholder one.
 */
export const branchKey = (dir: string) => `odin.${dir}.branch`;

/**
 * The session's branch starts as a placeholder named after its id; the agent
 * renames it after the work, so the PR, a move to my computer and an app that
 * shows its branch all read as the work, not as `odin/1a2b3c4d`.
 */
export const BRANCH_RENAME_RULE =
	"That branch name is only a placeholder: unless you switch to a branch that already has a name for the work, as soon as you know what the work is, and before your first push, rename it to a short name for the work with git branch -m (e.g. fix/login-timeout), and keep working in the same folder.";

/** Single-quote for a POSIX shell. */
export const sh = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/** `~/x` as `"$HOME"/x`, so the shell expands it inside quotes too. */
export const homePath = (path: string) =>
	path === "~"
		? '"$HOME"'
		: path.startsWith("~/")
			? `"$HOME"/${sh(path.slice(2))}`
			: sh(path);

/** The tokens' file, as `KEY='value'` lines the run script sources. */
export function secretsFile(env: Record<string, string | undefined>): string {
	return Object.entries(env)
		.filter((entry): entry is [string, string] => Boolean(entry[1]))
		.map(([key, value]) => `${key}=${sh(value)}\n`)
		.join("");
}

/** Reads the tokens from stdin into a fresh 0600 dir in /dev/shm; prints the dir. */
export const stashScript =
	'umask 077; d=$(mktemp -d -p /dev/shm odin.XXXXXX) && cat > "$d/env" && echo "$d"';

/**
 * A host's first Claude stops at the theme picker, the folder-trust question
 * and the one-time "Bypass Permissions mode" warning (sessions run with
 * --dangerously-skip-permissions), with nobody watching: the chat view only
 * says Working. Mark them answered - the first two in ~/.claude.json, for
 * the folder the session starts in (argv[1]), the warning in
 * ~/.claude/settings.json, as Odin does on this computer. The same file gets
 * this computer's Slack rules: drafts allowed, and sending as the user denied
 * unless argv[2] is "allow-send" (Settings > Personalization), which takes
 * back only those deny rules. argv[2] "allow-session" (some session's card
 * says "Let this session send Slack messages") takes them back too, and
 * leaves the block to the per-session hook, which is there whenever argv[2]
 * is not "allow-send" (agent-setup/slack-tools.ts).
 */
export const SKIP_FIRST_RUN = `import json, os, sys
def load(p):
    try:
        return json.load(open(p))
    except Exception:
        return {}
p = os.path.expanduser("~/.claude.json")
c = load(p)
c.setdefault("hasCompletedOnboarding", True)
c.setdefault("theme", "dark")
c.setdefault("projects", {}).setdefault(sys.argv[1], {})["hasTrustDialogAccepted"] = True
json.dump(c, open(p, "w"), indent=2)
p = os.path.expanduser("~/.claude/settings.json")
s = load(p)
before = json.dumps(s, sort_keys=True)
s["skipDangerousModePermissionPrompt"] = True
perms = s.get("permissions") if isinstance(s.get("permissions"), dict) else {}
mode = sys.argv[2] if len(sys.argv) > 2 else ""
send = mode == "allow-send"
deny_rules = ${JSON.stringify(SLACK_DENY_RULES)}
deny = [r for r in (perms.get("deny") if isinstance(perms.get("deny"), list) else []) if r not in deny_rules]
perms["deny"] = deny if send or mode == "allow-session" else deny + deny_rules
hooks = s.get("hooks") if isinstance(s.get("hooks"), dict) else {}
pre = [g for g in (hooks.get("PreToolUse") if isinstance(hooks.get("PreToolUse"), list) else []) if not (isinstance(g, dict) and any(isinstance(h, dict) and ${JSON.stringify(SLACK_SEND_HOOK_MARKER)} in str(h.get("command")) for h in g.get("hooks") or []))]
if not send:
    pre.append({"matcher": ${JSON.stringify(SLACK_SEND_HOOK_MATCHER)}, "hooks": [{"type": "command", "command": ${JSON.stringify(SLACK_SEND_HOOK_COMMAND)}, "timeout": 15}]})
if pre or "PreToolUse" in hooks:
    hooks["PreToolUse"] = pre
    s["hooks"] = hooks
allow = perms.get("allow") if isinstance(perms.get("allow"), list) else []
perms["allow"] = allow + [r for r in ${JSON.stringify(SLACK_ALLOW_RULES)} if r not in allow]
s["permissions"] = perms
if json.dumps(s, sort_keys=True) != before:
    os.makedirs(os.path.dirname(p), exist_ok=True)
    json.dump(s, open(p, "w"), indent=2)`;

/**
 * The GitHub CLI, so the agent can open PRs from the host. Downloaded into
 * the user's ~/.odin/bin when the host has no gh of its own, or when the copy
 * there is older than the pin, checked by SHA-256. What a session runs as `gh`
 * is Odin's wrapper at ~/.local/bin/gh (GITHUB_HELPERS_SCRIPT), which signs
 * each call in with the current token.
 */
const GH_VERSION = "2.108.0";
const GH_SHA256: Record<string, string> = {
	amd64: "09e70fd99387e52be0194131aafbac111d3404970ccc0a936f77654bba5f691e",
	arm64: "46bb1b078dc84ce817b6a14dc1eeb3e1d7c7e6c16f61a84b73ed8a2f4466df02",
};
export const ghInstallScript = [
	'if if [ -x "$HOME/.odin/bin/gh" ]; then',
	`  v=$("$HOME/.odin/bin/gh" --version 2>/dev/null | awk 'NR==1{print $3}'); [ "$(printf '%s\\n' ${GH_VERSION} "$v" | sort -V | head -1)" != ${GH_VERSION} ]`,
	'else ! type -aP gh 2>/dev/null | grep -qvx "$HOME/.local/bin/gh"; fi; then',
	'  case "$(uname -m)" in aarch64|arm64) a=arm64;; *) a=amd64;; esac',
	`  [ "$a" = arm64 ] && sum=${GH_SHA256.arm64} || sum=${GH_SHA256.amd64}`,
	`  f=gh_${GH_VERSION}_linux_$a; t=$(mktemp -d)`,
	`  curl -fsSL --connect-timeout 10 -o "$t/gh.tgz" "https://github.com/cli/cli/releases/download/v${GH_VERSION}/$f.tar.gz" &&`,
	'  echo "$sum  $t/gh.tgz" | sha256sum -c --quiet &&',
	'  tar -xzf "$t/gh.tgz" -C "$t" && mkdir -p "$HOME/.odin/bin" && mv "$t/$f/bin/gh" "$HOME/.odin/bin/gh.new" && mv -f "$HOME/.odin/bin/gh.new" "$HOME/.odin/bin/gh"',
	'  rm -rf "$t"',
	"fi",
].join("\n");

/**
 * A current Node for sessions on the host: an image's own node is often 20,
 * which has no global WebSocket or Promise.withResolvers, so scripts Claude
 * writes there failed. Host setup (run as root) puts Node 22 in
 * HOST_NODE_DIR, pinned by SHA-256, when the host's node is missing or older
 * than 22. The host's own node stays where it is for everything else; only a
 * session's PATH puts this one first (NODE_ON_PATH).
 */
export const HOST_NODE_DIR = "/opt/odin-node";
const NODE_VERSION = "22.23.5";
const NODE_SHA256: Record<string, string> = {
	arm64: "8bd3dc69eee8f3f226315a80d7d1d4faccf217a4c8fae500168ac2e38f3bdba3",
	x64: "c54118104acc524633b5abe106bbf44a53126ec8b4e5fa105cb92b5d7de8a1a1",
};
/** Exits 0 when the `node` on PATH is 22 or newer. */
const NODE_IS_CURRENT = `node -e 'process.exit(+process.versions.node.split(".")[0] < 22)' 2>/dev/null`;
export const nodeInstallScript = (dir = HOST_NODE_DIR) =>
	[
		`if [ "$(${dir}/bin/node -v 2>/dev/null)" != v${NODE_VERSION} ] && ! ${NODE_IS_CURRENT}; then`,
		`  case "$(uname -m)" in aarch64|arm64) a=arm64; sum=${NODE_SHA256.arm64};; *) a=x64; sum=${NODE_SHA256.x64};; esac`,
		`  f=node-v${NODE_VERSION}-linux-$a; t=$(mktemp -d)`,
		`  curl -fsSL -o "$t/node.tgz" "https://nodejs.org/dist/v${NODE_VERSION}/$f.tar.gz" &&`,
		'  echo "$sum  $t/node.tgz" | sha256sum -c --quiet &&',
		`  tar -xzf "$t/node.tgz" -C "$t" && rm -rf ${dir} && mv "$t/$f" ${dir}`,
		'  rm -rf "$t"',
		"fi",
	].join("\n");
/** A session's PATH: Odin's Node first, unless the host's own is current. */
export const NODE_ON_PATH = `[ -x ${HOST_NODE_DIR}/bin/node ] && ! ${NODE_IS_CURRENT} && export PATH="${HOST_NODE_DIR}/bin:$PATH"`;

/**
 * How a session on the host signs in to GitHub: never with a token in its
 * environment, which is fixed at launch and dies eight hours later with the
 * work stranded on the host. git's credential helper and gh ask Odin's host
 * service for the current token at the moment of use (GET /token, loopback,
 * answered to this Linux user alone), and the service keeps it fresh:
 * the host's own sign-in refreshed there, or the laptop's latest copy.
 *
 * The helper tells the service the repo (useHttpPath), so a repo of another
 * account allowed on the host gets that account's token, and an org's repo
 * gets the account that can see it: a session pins one account
 * (ODIN_GITHUB_LOGIN), and git in another repo on the host (a QA run in the
 * clone of an org repo the session's account isn't in) got "Repository not
 * found" with it. `erase` is git saying GitHub refused the token: the
 * service then refreshes once.
 */
const SERVICE_TOKEN_URL =
	"http://127.0.0.1:$((40000 + $(id -u) % 10000 * 2))/token?service=github&login=$ODIN_GITHUB_LOGIN";
export const GIT_CREDENTIAL_HELPER = `#!/bin/sh
# Odin's git credential helper on a remote host: GitHub gets the token Odin's
# host service holds now, so a push never goes stale. See Odin's session.ts.
url="${SERVICE_TOKEN_URL}"
in=$(cat)
owner=$(printf '%s\\n' "$in" | sed -n 's#^path=\\([^/]*\\)/.*#\\1#p' | head -1 | tr -cd 'A-Za-z0-9-')
repo=$(printf '%s\\n' "$in" | sed -n 's#^path=[^/]*/\\([^/]*\\).*#\\1#p' | head -1 | sed 's/\\.git$//' | tr -cd 'A-Za-z0-9._-')
case "$1" in
get)
  t=$(curl -sf -m 20 "$url&owner=$owner&repo=$repo") && [ -n "$t" ] && printf 'username=x-access-token\\npassword=%s\\n' "$t"
  ;;
erase)
  printf '%s\\n' "$in" | sed -n 's/^password=//p' | curl -sf -m 30 --data-binary @- "$url&owner=$owner&repo=$repo" >/dev/null
  ;;
esac
exit 0
`;

/**
 * `gh` on the host: each call gets GH_TOKEN from the service, so gh never
 * answers "Bad credentials" after eight hours. Runs Odin's own gh, else the
 * next one on PATH. A session from before this wrapper keeps its old
 * GH_TOKEN when the service has none to give.
 */
export const GH_WRAPPER = `#!/bin/bash
# Odin's gh on a remote host: signed in with the token Odin's host service
# holds now, for the account of the repo here. See Odin's session.ts.
origin=$(git config --get remote.origin.url 2>/dev/null)
owner=$(printf %s "$origin" | sed -n 's#.*github\\.com[:/]\\([^/]*\\)/.*#\\1#p' | tr -cd 'A-Za-z0-9-')
repo=$(printf %s "$origin" | sed -n 's#.*github\\.com[:/][^/]*/\\([^/]*\\)$#\\1#p' | sed 's/\\.git$//' | tr -cd 'A-Za-z0-9._-')
t=$(curl -sf -m 20 "${SERVICE_TOKEN_URL}&owner=$owner&repo=$repo") && [ -n "$t" ] && export GH_TOKEN="$t"
real="$HOME/.odin/bin/gh"
if [ ! -x "$real" ]; then
  for c in $(type -aP gh); do [ "$c" -ef "$0" ] || { real=$c; break; }; done
fi
[ -x "$real" ] || { echo "gh is not installed on this host." >&2; exit 127; }
exec "$real" "$@"
`;

const installFile = (path: string, content: string) =>
	`printf %s ${sh(Buffer.from(content).toString("base64"))} | base64 -d > ${path}.$$ && chmod 755 ${path}.$$ && mv -f ${path}.$$ ${path}`;

/**
 * A host has no Odin of its own to run the 10-minute worktree pruner
 * (prune-worktrees.ts), and its sessions stay open for days, so their
 * worktrees outlived the merged PRs: 72 of them on one host. The user's Odin
 * puts the script here with each token push (host-tokens), and every
 * session's run script runs it (pruneLoop).
 */
const PRUNE_SCRIPT = '"$HOME/.odin/prune-worktrees.sh"';
export const pruneInstallScript = (text: string | null) =>
	text ? installFile(PRUNE_SCRIPT, text) : "";

/**
 * One prune pass over every repo with worktrees under the clone folder and
 * ~/repos, at most every 10 min for the whole user: each session runs the
 * loop, the lock and the timestamp make one of them do it. A session's first
 * pass runs as it starts: a host restart, or sessions that live under 10 min,
 * otherwise go without one. The last pass's
 * output stays in ~/.odin/prune.log. Host sessions sit idle for weeks, so
 * on a host a worktree whose work hasn't landed loses its installs after
 * IDLE_SLIM_DAYS and goes after IDLE_REMOVE_DAYS (its branch keeps the
 * commits; scripts/prune-worktrees.sh), and once a week the package caches
 * are trimmed (TRIM_CACHES): nothing else bounded the disk.
 */
const IDLE_SLIM_DAYS = 3;
const IDLE_REMOVE_DAYS = 14;
/**
 * Package caches, trimmed at most once a week: each tool's own command, so a
 * cache is never left half there. An install fetches what it needs again.
 */
const TRIM_CACHES = `[ -n "$(find "$HOME/.odin/caches-trimmed-at" -mtime -7 2>/dev/null)" ] || { touch "$HOME/.odin/caches-trimmed-at"; cd "$HOME"; ! command -v pnpm >/dev/null || pnpm store prune; ! command -v bun >/dev/null || bun pm cache rm; ! command -v npm >/dev/null || npm cache clean --force; ! command -v uv >/dev/null || uv cache prune; }`;
export const prunePass = (root: string) =>
	`[ -n "$(find "$HOME/.odin/pruned-at" -mmin -10 2>/dev/null)" ] && exit; touch "$HOME/.odin/pruned-at"; exec >"$HOME/.odin/prune.log" 2>&1; seen=; for g in ${root}/*/.git "$HOME"/repos/*/.git; do [ -d "$g/worktrees" ] || continue; r=$(cd "\${g%/.git}" && pwd -P) || continue; case " $seen " in *" $r "*) continue ;; esac; seen="$seen $r"; PRUNE_IDLE_SLIM_DAYS=${IDLE_SLIM_DAYS} PRUNE_IDLE_REMOVE_DAYS=${IDLE_REMOVE_DAYS} bash ${PRUNE_SCRIPT} "$r"; done; ${TRIM_CACHES}`;
/**
 * The pass goes on disk too, for the host's hourly prune of every user
 * (host-service.ts HOST_PRUNE_ALL_SH): a user with no open session gets it.
 */
const PRUNE_PASS = '"$HOME/.odin/prune-pass.sh"';
const pruneLoop = (root: string) =>
	`( ${installFile(PRUNE_PASS, prunePass(root))}; while kill -0 $$ 2>/dev/null; do [ -f ${PRUNE_SCRIPT} ] && flock -n "$HOME/.odin/prune.lock" bash -c ${sh(prunePass(root))}; sleep 600; done ) >/dev/null 2>&1 &`;

/**
 * Puts the helper and the wrapper on disk and names the helper in the user's
 * ~/.gitconfig. On disk, not in a session's environment, so a session already
 * running picks them up at its next git or gh call. A gh binary an older Odin
 * put at the wrapper's path moves aside first. Run under the setup lock:
 * ~/.gitconfig takes one writer at a time.
 */
export const GITHUB_HELPERS_SCRIPT = [
	'mkdir -p "$HOME/.odin/bin" "$HOME/.local/bin"',
	'if [ -f "$HOME/.local/bin/gh" ] && [ "$(head -c 2 "$HOME/.local/bin/gh")" != "#!" ]; then mv -f "$HOME/.local/bin/gh" "$HOME/.odin/bin/gh"; fi',
	installFile('"$HOME/.odin/bin/git-credential-odin"', GIT_CREDENTIAL_HELPER),
	installFile('"$HOME/.local/bin/gh"', GH_WRAPPER),
	'git config --global --replace-all credential.https://github.com.helper "!$HOME/.odin/bin/git-credential-odin" 2>/dev/null',
	"git config --global credential.https://github.com.useHttpPath true 2>/dev/null",
].join("\n");

/**
 * Claude's Stop and StopFailure hooks on the host. Every turn's end is marked
 * in ~/.odin/night/stopped/<session>, which is how the night runner knows
 * the last session stopped working. A turn that failed on a usage or spend
 * limit also flips the plan-limit switch, as claude-auto does on the laptop:
 * five hours in ~/.claude/plan-limit.json (a weekly limit just records
 * again), during which sessions start on the user's API key. A session on
 * the plan that has a key to fall back to is stopped and named in
 * ~/.odin/resume-<run script pid>, so the run script resumes it on the key.
 * The other way too: a session on the key whose turn ends after the limit
 * has passed, or whose turn failed with "Invalid API key", is resumed on the
 * plan, which brings back the claude.ai connectors (Gmail and the rest) that
 * the key turns off.
 */
const TURN_END_HOOK = `import json, os, subprocess, sys, time
raw = sys.stdin.read()
try:
    session = json.loads(raw).get("session_id") or ""
except Exception:
    session = ""
stopped = os.path.expanduser("~/.odin/night/stopped")
os.makedirs(stopped, exist_ok=True)
if session and "/" not in session:
    open(os.path.join(stopped, session), "w").close()
def resume():
    run = os.environ.get("ODIN_RUN_PID", "")
    if not (run and session and os.environ.get("ODIN_HAS_FALLBACK_KEY")):
        return
    pid = os.getppid()
    while pid > 1:
        parent = open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()[1]
        if parent == run:
            break
        pid = int(parent)
    if pid > 1:
        open(os.path.expanduser(f"~/.odin/resume-{run}"), "w").write(session)
        # Claude waits for this hook; stop it once the hook has returned.
        subprocess.Popen(["sh", "-c", f"sleep 2; kill {pid}"], start_new_session=True)
state = os.path.expanduser("~/.claude/plan-limit.json")
if os.environ.get("ODIN_TURN") == "failed" and "limit" in raw.lower():
    # Written whole, then moved into place: the laptop's own plan-limit hook,
    # synced here, writes this file at the same moment, and two open-and-write
    # calls interleave into a file neither side can read afterwards.
    with open(f"{state}.{os.getpid()}", "w") as f:
        json.dump({"until": time.time() + 5 * 3600}, f)
    os.replace(f"{state}.{os.getpid()}", state)
    if not os.environ.get("ANTHROPIC_API_KEY"):
        resume()
elif os.environ.get("ANTHROPIC_API_KEY"):
    try:
        until = float(json.load(open(state)).get("until", 0))
    except Exception:
        until = 0
    if until <= time.time() or "invalid api key" in raw.lower():
        resume()`;

/**
 * A Resume of a conversation (argv[1]) whose last reply is Claude's usage-limit
 * error: the limit is recorded, five hours like TURN_END_HOOK, so the session
 * starts on the API key. A session stuck at the limit's message may never
 * have run the turn-end hook that records it.
 */
export const RECORD_LIMIT_HIT = `import glob, json, os, sys, time
paths = glob.glob(os.path.expanduser(f"~/.claude/projects/*/{sys.argv[1]}.jsonl"))
last = None
for line in open(paths[0]) if paths else []:
    try:
        entry = json.loads(line)
    except Exception:
        continue
    if entry.get("type") in ("user", "assistant") and not entry.get("isMeta"):
        last = entry
if not last or not last.get("isApiErrorMessage") or last.get("error") != "rate_limit":
    sys.exit(1)
state = os.path.expanduser("~/.claude/plan-limit.json")
try:
    until = float(json.load(open(state)).get("until", 0))
except Exception:
    until = 0
if until > time.time():
    sys.exit(0)
with open(f"{state}.{os.getpid()}", "w") as f:
    json.dump({"until": time.time() + 5 * 3600}, f)
os.replace(f"{state}.{os.getpid()}", state)`;

/**
 * Exits 0 when the conversation (argv[1]) stopped mid-turn: its last message
 * is a tool result, a prompt with no answer, or a reply cut off before its
 * end. A Resume with no prompt then says Continue, as a local one does for a
 * session that died working. An Esc ("[Request interrupted") is not cut off.
 */
export const CUT_OFF_TURN = `import glob, json, os, sys
paths = glob.glob(os.path.expanduser(f"~/.claude/projects/*/{sys.argv[1]}.jsonl"))
last = None
for line in open(paths[0]) if paths else []:
    try:
        entry = json.loads(line)
    except Exception:
        continue
    if entry.get("type") in ("user", "assistant") and not entry.get("isMeta"):
        last = entry
if not last:
    sys.exit(1)
message = last.get("message") or {}
if last["type"] == "assistant":
    sys.exit(0 if message.get("stop_reason") in (None, "tool_use") else 1)
content = message.get("content")
text = content if isinstance(content, str) else " ".join(str(b.get("text", "")) for b in content or [] if isinstance(b, dict))
sys.exit(1 if "[Request interrupted" in text else 0)`;

/**
 * Prints the folder the conversation (argv[1]) is filed under: the one of its
 * cwds whose name Claude gave its projects folder. `claude --resume` finds it
 * only from there. A session that started in ~/repos and then made its own
 * worktree resumed in the worktree and got "No conversation found with
 * session ID".
 */
export const CONVERSATION_DIR = `import glob, json, os, re, sys
for path in glob.glob(os.path.expanduser(f"~/.claude/projects/*/{sys.argv[1]}.jsonl"))[:1]:
    filed = os.path.basename(os.path.dirname(path))
    for line in open(path):
        try:
            cwd = json.loads(line).get("cwd")
        except Exception:
            continue
        if isinstance(cwd, str) and re.sub(r"[^A-Za-z0-9]", "-", cwd) == filed:
            print(cwd)
            sys.exit(0)
sys.exit(1)`;

/**
 * Exits 0 when the conversation (argv[1]) took the prompt (argv[2], base64)
 * since argv[3] (ms): as a turn of its own, or queued for after the one
 * running. A reconnect's attach asks before it puts the prompt in again. A
 * minute's slack covers the laptop's clock against the host's.
 */
export const PROMPT_TAKEN = `import base64, datetime, glob, json, os, sys
paths = glob.glob(os.path.expanduser(f"~/.claude/projects/*/{sys.argv[1]}.jsonl"))
prompt = base64.b64decode(sys.argv[2]).decode().strip()
since = int(sys.argv[3]) - 60000
for line in open(paths[0]) if paths else []:
    try:
        entry = json.loads(line)
        at = datetime.datetime.fromisoformat(entry["timestamp"].replace("Z", "+00:00")).timestamp() * 1000
    except Exception:
        continue
    if at < since or entry.get("isMeta"):
        continue
    if entry.get("type") == "user":
        content = (entry.get("message") or {}).get("content")
    elif entry.get("type") == "queue-operation" and entry.get("operation") == "enqueue":
        content = entry.get("content")
    else:
        continue
    texts = [content] if isinstance(content, str) else [str(b.get("text", "")) for b in content or [] if isinstance(b, dict)]
    if prompt in (t.strip() for t in texts) or "\\n".join(texts).strip() == prompt:
        sys.exit(0)
sys.exit(1)`;

/**
 * On the API key while the plan is limited, with the key pre-approved. A
 * limit the laptop recorded (ODIN_PLAN_LIMITED_UNTIL) is kept here too, so the
 * host starts on the key as claude-auto does there, instead of failing its
 * first turn on the plan to find out. A key the API turns away (401) stays
 * on the plan, so a stale key never fails a session with "Invalid API key";
 * no answer keeps the key.
 */
export const USE_API_KEY_IF_LIMITED = `import json, os, sys, time
state = os.path.expanduser("~/.claude/plan-limit.json")
try:
    until = float(json.load(open(state)).get("until", 0))
except Exception:
    until = 0
laptop = float(os.environ.get("ODIN_PLAN_LIMITED_UNTIL") or 0)
if laptop > max(until, time.time()):
    until = laptop
    with open(f"{state}.{os.getpid()}", "w") as f:
        json.dump({"until": until}, f)
    os.replace(f"{state}.{os.getpid()}", state)
if until <= time.time():
    sys.exit(1)
import urllib.error, urllib.request
try:
    urllib.request.urlopen(urllib.request.Request(
        (os.environ.get("ANTHROPIC_BASE_URL") or "https://api.anthropic.com").rstrip("/") + "/v1/models",
        headers={"x-api-key": os.environ["ODIN_FALLBACK_API_KEY"], "anthropic-version": "2023-06-01"},
    ), timeout=5)
except urllib.error.HTTPError as e:
    if e.code == 401:
        sys.exit(1)
except Exception:
    pass
p = os.path.expanduser("~/.claude.json")
try:
    c = json.load(open(p))
except Exception:
    c = {}
r = c.setdefault("customApiKeyResponses", {"approved": [], "rejected": []})
k = os.environ["ODIN_FALLBACK_API_KEY"][-20:]
if k not in r.setdefault("approved", []):
    r["approved"].append(k)
json.dump(c, open(p, "w"), indent=2)`;

/**
 * On the key while the plan is limited, on the plan once it isn't: the key
 * turns off the claude.ai connectors, so a session never stays on it longer
 * than the limit.
 */
const KEY_OR_PLAN = `if [ -n "$fallback" ] && ODIN_FALLBACK_API_KEY="$fallback" python3 -c ${sh(USE_API_KEY_IF_LIMITED)}; then export ANTHROPIC_API_KEY="$fallback"; else unset ANTHROPIC_API_KEY; fi`;

/**
 * Odin's status hook, as on the laptop: it tells the card the session is
 * Working, needs you, or is done, through the host's ODIN_PORT. The laptop's
 * notify.sh goes over with the session's files (HOST_NOTIFY_HOOK). The
 * laptop's own entries in a synced settings.json need ODIN_HOME_DIR, unset
 * here, so they stay quiet and nothing reports twice.
 */
export const HOST_NOTIFY_HOOK = ".odin/notify.sh";
const notify = (matcher?: string) => ({
	...(matcher ? { matcher } : {}),
	hooks: [
		{
			type: "command",
			command:
				'[ ! -f "$HOME/.odin/notify.sh" ] || ODIN_AGENT_ID=claude bash "$HOME/.odin/notify.sh"',
		},
	],
});

/**
 * Claude Code saves a hook's added context past 10,000 characters to a file
 * and shows the agent a 2 KB preview, so a long host note goes out in parts,
 * one SessionStart hook each. Part 0 is $ODIN_RULES_START, part i
 * ${ODIN_RULES_START%.json}-i.json.
 */
export const START_NOTE_PART_CHARS = 9000;
export const START_NOTE_PARTS = 8;
const startNotePart = (i: number) =>
	i === 0 ? '"$ODIN_RULES_START"' : `"\${ODIN_RULES_START%.json}-${i}.json"`;

/** The note split on line ends into parts of at most START_NOTE_PART_CHARS. */
export function splitStartNote(note: string): string[] {
	const parts: string[] = [];
	let part = "";
	for (const line of note.trim().split("\n")) {
		for (let rest = line; ; ) {
			const room = START_NOTE_PART_CHARS - (part ? part.length + 1 : 0);
			if (rest.length <= room) {
				part = part ? `${part}\n${rest}` : rest;
				break;
			}
			if (part) {
				parts.push(part);
				part = "";
				continue;
			}
			parts.push(rest.slice(0, START_NOTE_PART_CHARS));
			rest = rest.slice(START_NOTE_PART_CHARS);
		}
	}
	if (part) parts.push(part);
	return parts.slice(0, START_NOTE_PARTS);
}

const startNoteHooks = Array.from({ length: START_NOTE_PARTS }, (_, i) => ({
	type: "command",
	command: `[ -s ${startNotePart(i)} ] && ! grep -qE '"source" *: *"startup"' && cat ${startNotePart(i)}; exit 0`,
}));

/** Writes the note's parts, and removes the parts a longer note left. */
const startNoteFiles = (note: string | null | undefined) => {
	const parts = note ? splitStartNote(note) : [];
	return [
		`rm -f "$ODIN_RULES_START" "\${ODIN_RULES_START%.json}"-*.json`,
		...parts.map(
			(additionalContext, i) =>
				`printf %s ${sh(
					Buffer.from(
						JSON.stringify({
							hookSpecificOutput: {
								hookEventName: "SessionStart",
								additionalContext,
							},
						}),
					).toString("base64"),
				)} | base64 -d > ${startNotePart(i)}`,
		),
	];
};

export const hostSettings = JSON.stringify({
	hooks: {
		// The launch prompt has the host note; a resume, /clear or compaction
		// gets it again here (the laptop's shell-rule.sh needs ODIN_HOME_DIR).
		SessionStart: [{ hooks: startNoteHooks }],
		UserPromptSubmit: [
			notify(),
			{
				hooks: [
					{
						type: "command",
						command:
							'[ -s "$ODIN_RULES_TURN" ] && cat "$ODIN_RULES_TURN"; exit 0',
					},
				],
			},
		],
		Stop: [
			{ hooks: [{ type: "command", command: "python3 ~/.odin/turn-end.py" }] },
			notify(),
		],
		StopFailure: [
			{
				hooks: [
					{
						type: "command",
						command: "ODIN_TURN=failed python3 ~/.odin/turn-end.py",
					},
				],
			},
			notify(),
		],
		PostToolUse: [
			notify("*"),
			{
				matcher: "Bash",
				hooks: [
					{
						type: "command",
						command: `[ -s "$ODIN_RULES" ] && grep -qE ${sh(PR_COMMAND)} && cat "$ODIN_RULES"; exit 0`,
					},
				],
			},
		],
		PostToolUseFailure: [notify("*")],
		PreToolUse: [notify("AskUserQuestion|ExitPlanMode")],
		PreCompact: [notify()],
		SessionEnd: [notify()],
	},
});

/**
 * How every session on the host starts Claude: with Odin's hooks and, like a
 * session on this computer (claudeLaunch), --dangerously-skip-permissions.
 * Without it the host's Claude ran in the user's default mode and stopped on
 * "Do you want to make this edit?" in a session nobody watches.
 */
export const hostClaude = `claude --dangerously-skip-permissions --settings ${sh(hostSettings)}`;

/**
 * The host's own Claude sign-in. A new one from the laptop (ODIN_CLAUDE_LOGIN_ID
 * not seen before) signs Claude in with its refresh token once; after that the
 * host refreshes its own. A host signed in that way drops the inference-only
 * setup token, which hides extra usage at a usage limit.
 */
export const CLAUDE_LOGIN_SCRIPT = [
	'if [ -n "$ODIN_CLAUDE_REFRESH_TOKEN" ] && [ "$(cat "$HOME/.odin/claude-login-id" 2>/dev/null)" != "$ODIN_CLAUDE_LOGIN_ID" ]; then',
	'  CLAUDE_CODE_OAUTH_REFRESH_TOKEN="$ODIN_CLAUDE_REFRESH_TOKEN" CLAUDE_CODE_OAUTH_SCOPES="$ODIN_CLAUDE_SCOPES" env -u CLAUDE_CODE_OAUTH_TOKEN -u ANTHROPIC_API_KEY claude auth login >/dev/null 2>&1 &&',
	'  mkdir -p "$HOME/.odin" && printf %s "$ODIN_CLAUDE_LOGIN_ID" > "$HOME/.odin/claude-login-id"',
	"fi",
	"unset ODIN_CLAUDE_REFRESH_TOKEN ODIN_CLAUDE_SCOPES ODIN_CLAUDE_LOGIN_ID",
	'[ -s "$HOME/.odin/claude-login-id" ] && unset CLAUDE_CODE_OAUTH_TOKEN',
].join("\n");

/**
 * The run script starts over inside its own user scope, capped at this
 * percent of the host's RAM with no swap. A runaway build (12 GB of bun) then
 * meets the kernel's out-of-memory killer inside this session only, which
 * stops its biggest process, instead of freezing every session on the host.
 * OOMPolicy=continue keeps the rest of the session (Claude, tmux) running:
 * systemd's default stops the whole scope on the first kill. An older systemd
 * that rejects OOMPolicy on a scope still gets the cap. It needs no
 * setup: the user's systemd manager does it, as on Ubuntu 24.04. Where that
 * fails (no user manager, another distro) the script runs without a cap.
 * First it makes itself killable: the host's sshd and SSM agent are shielded
 * from that killer (aws-instances.ts HOST_MEMORY_GUARD_SCRIPT), a login
 * inherits their -1000, and with every process shielded the killer found
 * nothing to stop and the session, or the whole host, froze at its cap.
 */
const SESSION_MEMORY_PERCENT = 50;
export const MEMORY_LIMIT_SCRIPT = [
	'if [ -z "$ODIN_MEMORY_SCOPE" ]; then',
	"  export ODIN_MEMORY_SCOPE=1",
	"  { echo 0 > /proc/$$/oom_score_adj; } 2>/dev/null",
	'  [ -n "$XDG_RUNTIME_DIR" ] || XDG_RUNTIME_DIR=/run/user/$(id -u); export XDG_RUNTIME_DIR',
	'  [ -n "$DBUS_SESSION_BUS_ADDRESS" ] || [ ! -S "$XDG_RUNTIME_DIR/bus" ] || export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"',
	`  max=$(awk '/^MemTotal:/ { printf "%dK", $2 * ${SESSION_MEMORY_PERCENT} / 100 }' /proc/meminfo 2>/dev/null)`,
	'  limit="systemd-run --user --scope --quiet -p MemoryMax=$max -p MemorySwapMax=0"',
	'  $limit -p OOMPolicy=continue true >/dev/null 2>&1 && limit="$limit -p OOMPolicy=continue"',
	'  if [ -n "$max" ] && $limit true >/dev/null 2>&1; then exec $limit bash "$0"; fi',
	"fi",
].join("\n");

/**
 * Whatever a session starts in the background (a dev server, a watcher) and
 * leaves behind stays in its scope after the run script ends, held by no one:
 * two leftover dev servers held 15 GB and filled a host's disk in a few hours
 * after their sessions moved on. When the run script exits, closed or with its
 * tmux session killed, this stops every process still in its scope: TERM,
 * then KILL a second later for what is left. Runs only inside the session's
 * own scope (MEMORY_LIMIT_SCRIPT), never in a cgroup it shares. ODIN_CGROUP
 * points it at another cgroup folder (tests).
 */
export const SESSION_CLEANUP = `cg=\${ODIN_CGROUP:-/sys/fs/cgroup$(cut -d: -f3- /proc/self/cgroup 2>/dev/null)}; if [ -n "$ODIN_CGROUP" ] || { [ -n "$ODIN_MEMORY_SCOPE" ] && [ "\${cg%.scope}" != "$cg" ]; }; then trap 'for s in TERM KILL; do l=$(grep -vx "$$" "$cg/cgroup.procs" 2>/dev/null) || break; kill -$s $l 2>/dev/null; [ $s = KILL ] || sleep 1; done' EXIT; trap 'exit 129' HUP; trap 'exit 143' TERM; fi`;

/**
 * The cap alone does not save a session from itself. Near the cap, with no
 * swap, the kernel keeps evicting the session's cached files (node, its
 * node_modules) and reading them back: the session freezes at the disk's read
 * limit, every session on the host slows with it, and the out-of-memory kill
 * never comes because each pass frees a little. Every 5 s this reads the
 * session's memory pressure (the share of time all its processes waited on
 * memory over the last 10 s) and, at 40% or more, kills its biggest process
 * and says so in the pane and in the host's journal (tag odin-memory).
 * Runs only inside a capped scope. ODIN_CGROUP
 * points it at another cgroup folder (tests).
 */
const MEMORY_PRESSURE_PERCENT = 40;
export const MEMORY_PRESSURE_WATCHER = `cg=\${ODIN_CGROUP:-/sys/fs/cgroup$(cut -d: -f3- /proc/self/cgroup 2>/dev/null)}; [ -r "$cg/memory.pressure" ] && [ "$(cat "$cg/memory.max" 2>/dev/null)" != max ] && ( while sleep 5; do kill -0 $$ 2>/dev/null || exit; f=$(awk '/^full/ { split($2, a, "="); print int(a[2]) }' "$cg/memory.pressure"); [ "\${f:-0}" -ge ${MEMORY_PRESSURE_PERCENT} ] || continue; set -- $(ps -o pid=,rss=,comm= -p "$(paste -sd, "$cg/cgroup.procs")" | sort -k2 -nr | head -1); [ -n "$1" ] && [ "$1" != $$ ] || continue; kill -KILL "$1" && { m="Odin stopped $3 ($(( $2 / 1024 )) MB): this session ran out of memory"; tmux display-message -t "$TMUX_PANE" "$m"; logger -t odin-memory "$m (user $(id -un), pid $1)"; } 2>/dev/null; sleep 30; done ) >/dev/null 2>&1 &`;

/**
 * The host's /etc/environment, for each name the session lacks. PAM reads it
 * only at a login, and a tmux server started without one (a Night Agent run,
 * an SSM start) hands every later session its own environment instead. The
 * host's AWS_CONFIG_FILE (where its `prod` profile is) and
 * CLAUDE_CREDENTIALS_SECRET were then missing, so acme-core's credentials
 * hook found no profile and a new host user got no CLAUDE_* credentials.
 * PATH is left alone: the session builds its own.
 */
export const hostEnvScript = (file = "/etc/environment") =>
	`[ -r ${sh(file)} ] && while IFS= read -r l || [ -n "$l" ]; do k=\${l%%=*}; [ "$k" != "$l" ] || continue; case "$k" in PATH|""|[0-9]*|*[!A-Za-z0-9_]*) continue;; esac; v=\${l#*=}; v=\${v#[\\"\\']}; v=\${v%[\\"\\']}; [ -n "\${!k+x}" ] || export "$k=$v"; done < ${sh(file)}`;

/**
 * An open session holds about 400 MB in its Claude process even when nothing
 * happens in it, and a host collects dozens. After this long with no output
 * in its tmux window, the run script stops Claude and waits for a key, then
 * resumes the same conversation. Longer than the longest /loop wakeup (1h),
 * so a session waiting on one is never stopped.
 */
const IDLE_STOP_SECONDS = 2 * 60 * 60;

/** The file that says a session's Claude was stopped for being idle. */
const idleMarker = (pane: string) =>
	`"$HOME/.odin/idle-stopped-${tmuxSession(pane)}"`;

/** A board reply to a stopped session, which resumes it with that prompt. */
const idlePrompt = (pane: string) =>
	`"$HOME/.odin/idle-prompt-${tmuxSession(pane)}"`;

/**
 * Checks every 5 min while the run script lives. A window quiet for
 * IDLE_STOP_SECONDS gets its Claude (the script's child) stopped, and the
 * marker tells the script to wait and resume instead of ending. A Claude
 * with a process of its own running (a background task, a dev server, an
 * MCP server) is left alone: stopping it would end that too.
 */
const idleWatcher = (pane: string) =>
	`( while sleep 300; do kill -0 $$ 2>/dev/null || exit; a=$(tmux display -p -t "$TMUX_PANE" '#{window_activity}' 2>/dev/null) || continue; [ $(( $(date +%s) - a )) -ge ${IDLE_STOP_SECONDS} ] || continue; c=$(pgrep -P $$ -x claude) || continue; pgrep -P $c >/dev/null && continue; touch ${idleMarker(pane)} && kill -TERM $c; done ) >/dev/null 2>&1 &`;

/** Where the pane puts this computer's copy of a conversation the host user lacks. */
export const sentConversation = (sessionId: string) =>
	`.odin/resume-${sessionId}.jsonl`;

/**
 * Whether this computer's copy (`size` bytes) goes over, given what the host
 * said of its own: its size, "" for none, anything else when it couldn't say.
 */
export function sendsConversation(there: string, size: number): boolean {
	if (there === "") return true;
	const hostSize = Number(there.trim());
	return /^\d+$/.test(there.trim()) && size > hostSize;
}

/**
 * Files the conversation the pane sent (sentConversation) under the folder
 * Claude starts in, or over this user's copy when the sent one is longer
 * (newer: it went on on my computer after a move there). A session that ran
 * as another Linux user on the host (before each Odin user got their own)
 * has its conversation in that user's home: Resume got "No conversation found".
 */
function placeConversation(sessionId: string): string {
	const sent = `"$HOME"/${sh(sentConversation(sessionId))}`;
	const id = sh(`${sessionId}.jsonl`);
	return `if [ -f ${sent} ]; then f=$(ls "$HOME"/.claude/projects/*/${id} 2>/dev/null | head -1); if [ -z "$f" ]; then d="$HOME/.claude/projects/$(printf %s "$PWD" | sed 's/[^A-Za-z0-9]/-/g')"; mkdir -p "$d" && mv -f ${sent} "$d"/${id}; elif [ "$(wc -c < ${sent})" -gt "$(wc -c < "$f")" ]; then mv -f ${sent} "$f"; fi; rm -f ${sent}; fi`;
}

/**
 * git never asks for a username or password in a host session. The run
 * script's setup (clone, fetch, worktree add) runs in the session's own
 * terminal, before Claude starts: when the host could not hand git a GitHub
 * token, git asked "Username for 'https://github.com/...'" there, and the
 * Continue a Resume types into the session went in as the username. Exported
 * for the whole session: a git that Claude runs could open the same terminal
 * and hang on the same question.
 */
export const NO_GIT_PROMPT =
	"export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never";

/** What runs inside tmux: tokens in, file gone, repo ready, Claude on. */
export function runScript(spec: RemoteSessionSpec, secretsDir: string): string {
	const root = homePath(spec.reposRoot);
	const repo = spec.repoName ? `${root}/${sh(spec.repoName)}` : root;
	// Every session gets its own worktree, so two on one repo never collide;
	// a resume finds the same one by name, or, after Done removed it, gets it
	// back from its branch, which Done keeps.
	const worktree = `${repo}/.worktrees/${sh(worktreeDir(spec.pane))}`;
	const named = `b=$(git -C ${repo} config --get ${sh(branchKey(worktreeDir(spec.pane)))}) && git -C ${repo} worktree add -q ${worktree} "$b"`;
	const addWorktree = `[ -d ${worktree} ] || { ${named}; } 2>/dev/null || git -C ${repo} worktree add -q -b ${sh(sessionBranch(spec.pane))} ${worktree} origin/HEAD 2>/dev/null || git -C ${repo} worktree add -q -b ${sh(sessionBranch(spec.pane))} ${worktree} 2>/dev/null || git -C ${repo} worktree add -q ${worktree} ${sh(sessionBranch(spec.pane))} 2>/dev/null || true`;
	// The prompt as Claude's last argument, in an array so a session with
	// nothing to say gets no argument at all. A reconnect's attach puts it in
	// only when the conversation has not taken it. A Resume with nothing to
	// say picks a cut-off turn back up.
	const resumed = spec.claudeArgs.match(/--resume (\S+)/)?.[1];
	const prompt = spec.prompt ? promptIn(spec) : "";
	const promptLines = [
		"p=()",
		prompt && spec.since
			? `${promptTaken(spec)} || p=(${prompt})`
			: prompt
				? `p=(${prompt})`
				: "",
		resumed
			? `[ "\${#p[@]}" -eq 0 ] && python3 -c ${sh(CUT_OFF_TURN)} ${sh(resumed)} 2>/dev/null && p=(Continue)`
			: "",
	];
	return [
		MEMORY_LIMIT_SCRIPT,
		hostEnvScript(),
		// The env vars the user brought from their computer (Settings), theirs alone.
		LOCAL_ENV_SCRIPT,
		MEMORY_PRESSURE_WATCHER,
		SESSION_CLEANUP,
		`if [ -f ${sh(secretsDir)}/env ]; then set -a; . ${sh(secretsDir)}/env; set +a; fi`,
		`rm -rf ${sh(secretsDir)}`,
		// Secrets a session asks for reach only its commands, through the scrub
		// (session-secrets/scrub.ts); without it the session has none.
		`mkdir -p "$HOME/.odin" && printf %s ${sh(Buffer.from(SECRET_SCRUB_SCRIPT).toString("base64"))} | base64 -d > "$HOME/.odin/${SECRET_SCRUB_SCRIPT_NAME}.$$" && chmod 755 "$HOME/.odin/${SECRET_SCRUB_SCRIPT_NAME}.$$" && mv -f "$HOME/.odin/${SECRET_SCRUB_SCRIPT_NAME}.$$" "$HOME/.odin/${SECRET_SCRUB_SCRIPT_NAME}" && [ -z "\${CLAUDE_CODE_SHELL_PREFIX:-}" ] && export CLAUDE_CODE_SHELL_PREFIX="$HOME/.odin/${SECRET_SCRUB_SCRIPT_NAME}"; true`,
		// Sessions starting together take turns at setup: clone, fetch and
		// worktree add on one repo, the Claude login and turn-end.py all
		// break when two runs write them at once. Waits 2 min at most.
		// One lock per host: sessions on different repos wait for each other too.
		'mkdir -p "$HOME/.odin" && exec 9>"$HOME/.odin/setup.lock" && flock -w 120 9 2>/dev/null',
		// Odin's host service when setup installed it (connector calls answered
		// there, the rest passed on); else the helper's tunnel to the laptop.
		// Both ports are this Linux user's own (hostPorts).
		`p=${HOST_PORT_SH}; curl -sf -m 2 http://127.0.0.1:$p/health >/dev/null && ODIN_PORT=$p || ODIN_PORT=$((p + 1))`,
		`export ODIN_PORT${spec.odinPane ? ` ODIN_PANE_ID=${sh(spec.odinPane)}` : ""}`,
		// Which of the laptop's cards this session is: the phone server on the
		// host (phone-host) answers the phone by that card's id.
		spec.odinPane
			? `mkdir -p "$HOME/.odin/panes" && printf %s ${sh(spec.odinPane)} > "$HOME/.odin/panes/"${sh(tmuxSession(spec.pane))}`
			: "",
		// GitHub: the account's login, not its token. git and gh get the
		// current token from the host service at each use (GITHUB_HELPERS_SCRIPT).
		spec.githubLogin ? `export ODIN_GITHUB_LOGIN=${sh(spec.githubLogin)}` : "",
		GITHUB_HELPERS_SCRIPT,
		NO_GIT_PROMPT,
		`mkdir -p ${root}`,
		// Nothing typed into the session reaches git here: stdin is /dev/null.
		spec.repoName && spec.cloneUrl
			? `[ -d ${repo}/.git ] || git clone ${sh(spec.cloneUrl)} ${repo} </dev/null || echo "Odin: could not clone ${spec.cloneUrl.replaceAll('"', "")}"`
			: "",
		spec.repoName
			? `git -C ${repo} fetch --quiet origin </dev/null || echo "Odin: could not fetch from GitHub on this host, so the session starts on the code it already has."`
			: "",
		spec.repoName ? addWorktree : "",
		spec.repoName ? `cd ${worktree} 2>/dev/null || cd ${repo}` : `cd ${repo}`,
		resumed
			? `d=$(python3 -c ${sh(CONVERSATION_DIR)} ${sh(resumed)} 2>/dev/null) && [ -d "$d" ] && cd "$d"; true`
			: "",
		resumed ? placeConversation(resumed) : "",
		`python3 -c ${sh(SKIP_FIRST_RUN)} "$PWD"${readOdinConfig().slackSendAllowed ? " allow-send" : anySessionMaySendSlack() ? " allow-session" : ""} 2>/dev/null || true`,
		NODE_ON_PATH,
		'export PATH="$HOME/.local/bin:$PATH"',
		CLAUDE_LOGIN_SCRIPT,
		ghInstallScript,
		`mkdir -p "$HOME/.odin" && printf %s ${sh(Buffer.from(TURN_END_HOOK).toString("base64"))} | base64 -d > "$HOME/.odin/turn-end.py.$$" && mv -f "$HOME/.odin/turn-end.py.$$" "$HOME/.odin/turn-end.py"`,
		// Claude must not hold the lock, or no other session starts until it exits.
		"exec 9>&-",
		resumed
			? `python3 -c ${sh(RECORD_LIMIT_HIT)} ${sh(resumed)} 2>/dev/null; true`
			: "",
		`if [ -n "$ODIN_FALLBACK_API_KEY" ] && python3 -c ${sh(USE_API_KEY_IF_LIMITED)}; then export ANTHROPIC_API_KEY="$ODIN_FALLBACK_API_KEY"; else unset ANTHROPIC_API_KEY; fi`,
		// Kept unexported, for resuming on the key when the plan runs out mid-session.
		'fallback="$ODIN_FALLBACK_API_KEY"',
		"unset ODIN_FALLBACK_API_KEY ODIN_PLAN_LIMITED_UNTIL",
		'export ODIN_RUN_PID=$$; [ -n "$fallback" ] && export ODIN_HAS_FALLBACK_KEY=1',
		// The rules for the host's hooks; a launch without one clears the old file.
		`export ODIN_RULES="$HOME/.odin/rules-"${sh(spec.pane)}.json ODIN_RULES_TURN="$HOME/.odin/rules-"${sh(spec.pane)}-turn.json ODIN_RULES_START="$HOME/.odin/rules-"${sh(spec.pane)}-start.json`,
		ruleFile("ODIN_RULES", spec.rules?.pr),
		ruleFile("ODIN_RULES_TURN", spec.rules?.turn),
		...startNoteFiles(spec.startNote),
		`rm -f ${idleMarker(spec.pane)}`,
		'[ -n "$TMUX_PANE" ] && command -v pgrep >/dev/null && ' +
			idleWatcher(spec.pane),
		`command -v flock >/dev/null && ${pruneLoop(root)}`,
		...promptLines,
		// A resume whose conversation Claude never saved (the connection dropped
		// before its first turn, a Resume after that) made `claude --resume`
		// print "No conversation found" and exit: a dead pane. Start it fresh
		// under the same id instead, with its prompt.
		resumed
			? `if ls "$HOME"/.claude/projects/*/${sh(`${resumed}.jsonl`)} >/dev/null 2>&1; then ${hostClaude} ${spec.claudeArgs} "\${p[@]}"; else printf '\\nOdin: this conversation was never saved here, so it starts a new one.\\n\\n'; ${hostClaude} ${spec.claudeArgs.replace(/--resume (\S+)/, "--session-id $1")} "\${p[@]}"; fi`
			: `${hostClaude} ${spec.claudeArgs} "\${p[@]}"`,
		// Stopped for being idle: the next prompt, typed here or a board reply
		// (left in idlePrompt), resumes the conversation with it. Enter alone
		// resumes it as it was.
		`while [ -e ${idleMarker(spec.pane)} ]; do clear; printf '\\nOdin stopped the session here after 2 hours with no output, to free memory on this host.\\nType a message to pick the conversation up with it, or press Enter.\\n\\n'; IFS= read -e -r -p '> ' m; rm -f ${idleMarker(spec.pane)}; ${KEY_OR_PLAN};${spec.repoName ? ` [ -d "$PWD" ] || { ${addWorktree}; cd ${worktree} 2>/dev/null || cd ${repo}; };` : ""} if [ -s ${idlePrompt(spec.pane)} ]; then m=$(cat ${idlePrompt(spec.pane)}); fi; rm -f ${idlePrompt(spec.pane)}; if [ -n "$m" ]; then ${hostClaude} --resume ${sh(spec.pane)} "$m"; elif python3 -c ${sh(CUT_OFF_TURN)} ${sh(spec.pane)} 2>/dev/null; then ${hostClaude} --resume ${sh(spec.pane)} Continue; else ${hostClaude} --resume ${sh(spec.pane)}; fi; done`,
		// Not exec: the run script stays Claude's parent, so the session can
		// move between the plan and the key again later.
		`while [ -s "$HOME/.odin/resume-$$" ]; do s=$(cat "$HOME/.odin/resume-$$"); rm -f "$HOME/.odin/resume-$$"; ${KEY_OR_PLAN}; if [ -n "$ANTHROPIC_API_KEY" ]; then ${hostClaude} --resume "$s" "Continue where you left off."; else ${hostClaude} --resume "$s"; fi; done`,
	]
		.filter(Boolean)
		.join("\n");
}

/** Writes one rule hook's answer to the file named in `variable`, or clears it. */
const ruleFile = (variable: string, output: string | null | undefined) =>
	output
		? `printf %s ${sh(Buffer.from(output).toString("base64"))} | base64 -d > "$${variable}"`
		: `rm -f "$${variable}"`;

/** The prompt, base64 so no quoting can break it, decoded in the shell. */
const promptB64 = (spec: RemoteSessionSpec) =>
	sh(Buffer.from(spec.prompt ?? "").toString("base64"));
const promptIn = (spec: RemoteSessionSpec) =>
	`"$(printf %s ${promptB64(spec)} | base64 -d)"`;
/** Exits 0 when the conversation took the prompt since the reconnect began. */
const promptTaken = (spec: RemoteSessionSpec) =>
	`python3 -c ${sh(PROMPT_TAKEN)} ${sh(spec.pane)} ${promptB64(spec)} ${sh(String(spec.since ?? 0))} 2>/dev/null`;

/**
 * Types text (`b64`, shell-quoted base64) into the Claude of a tmux session
 * (`session`, shell-quoted): a bracketed paste, so its lines stay one
 * message, then Enter - or `keys`, as Ctrl+X Ctrl+S for the board's Send now.
 */
const pasteIntoTmux = (session: string, b64: string, keys = "Enter") =>
	`printf %s ${b64} | base64 -d | tmux load-buffer -b odin-reply-$$ - && tmux paste-buffer -p -d -b odin-reply-$$ -t ${session} && sleep 0.5 && tmux send-keys -t ${session} ${keys}`;

/**
 * A reply to a session on this host, typed in on the host itself: the way a
 * board reply that resumes a host session is (attachScript), for the phone
 * when the laptop is away (phone-host). A Claude the idle watcher stopped
 * takes it as the prompt it resumes with. Exits 3 when the session's tmux
 * session is gone.
 */
export function hostReplyScript(pane: string, text: string, now = false) {
	const session = sh(tmuxSession(pane));
	const b64 = sh(Buffer.from(text).toString("base64"));
	return [
		`tmux has-session -t ${session} 2>/dev/null || exit 3`,
		`if [ -e ${idleMarker(pane)} ]; then printf %s ${b64} | base64 -d > ${idlePrompt(pane)} && tmux send-keys -t ${session} Enter; else ${pasteIntoTmux(session, b64, now ? "C-x C-s" : "Enter")}; fi`,
	].join("\n");
}

/**
 * Exits 0 while the pane runs the run script's setup (or a git it started)
 * instead of Claude: a reply pasted then would land in that, not in Claude.
 */
const STILL_SETTING_UP = (session: string) =>
	`case "$(tmux display -p -t ${session} '#{pane_current_command}' 2>/dev/null)" in bash|sh|git|git-*|flock|ssh|python3) true ;; *) false ;; esac`;

/** Reattach, or start the session in tmux. Runs as `bash -lc` in the terminal channel. */
export function attachScript(
	spec: RemoteSessionSpec,
	secretsDir: string,
): string {
	const session = sh(tmuxSession(spec.pane));
	const run = runScript(spec, secretsDir);
	// A reply that resumes a session still up in tmux: pasted into its Claude,
	// which the run script's prompt never reaches. Behind the attach, once
	// Claude is the pane's command: while the run script still sets up, keys
	// land in its pty and come out in Claude as a second copy of the prompt
	// the script hands it. A reconnect pastes only what Claude never took.
	const paste = pasteIntoTmux(session, promptB64(spec));
	const reply =
		spec.prompt && /--resume\b/.test(spec.claudeArgs)
			? `( for _ in $(seq 1 120); do [ "$(tmux display -p -t ${session} '#{pane_current_command}' 2>/dev/null)" = claude ] && break; if [ -e ${idleMarker(spec.pane)} ]; then printf %s ${promptB64(spec)} | base64 -d > ${idlePrompt(spec.pane)} && tmux send-keys -t ${session} Enter; exit 0; fi; sleep 1; done; ${STILL_SETTING_UP(session)} && exit 0; sleep 2; ${spec.since ? `${promptTaken(spec)} || ` : ""}{ ${paste}; }; ) >/dev/null 2>&1 & `
			: "";
	return [
		// tmux sizes a window to one attached client. Its default, `latest`, is
		// whichever client attached most recently - and a dropped connection,
		// a remounted pane or a Resume leaves the previous SSH client attached
		// at the spawn default (80x24), so that stale client, not the live
		// viewer, pins Claude's TUI to 80 columns the moment it becomes the
		// latest. `largest` sizes the window to the biggest attached client, so
		// the real wide viewer wins over a leftover 80x24 one. The attach below
		// also detaches every other client (-d): a leftover client wider than
		// the live viewer (the drawer before the brief took 340px off it, a
		// connection that dropped without sshd noticing) made tmux draw the
		// window at that width into the narrower terminal, and lines piled
		// over each other there. Each pane has its own tmux session, so the
		// only other client is an older connection of the same pane.
		"tmux set-option -g window-size largest 2>/dev/null",
		// Claude Code owns the mouse, so a drag is its selection, and its copy is
		// an OSC 52 that tmux drops by default. These pass it on to Odin, which
		// puts it on the Mac clipboard. Set on the server, so a session the
		// Night Agent started gets them at the next attach.
		"tmux set-option -g set-clipboard on 2>/dev/null",
		"tmux set-option -g allow-passthrough on 2>/dev/null",
		spec.fresh ? `tmux kill-session -t ${session} 2>/dev/null` : "",
		`if tmux has-session -t ${session} 2>/dev/null; then rm -rf ${sh(secretsDir)}; ${reply}exec tmux attach -d -t ${session}; fi`,
		`cat > ${sh(secretsDir)}/run.sh <<'ODIN_RUN'`,
		run,
		"ODIN_RUN",
		`exec tmux new-session -s ${session} "bash ${sh(secretsDir)}/run.sh"`,
	]
		.filter(Boolean)
		.join("\n");
}

/** Tokens waiting for their pane's helper: single use, two minutes. */
const tickets = new Map<string, { env: string; expires: number }>();

export function issueTicket(env: string, now = Date.now()): string {
	const ticket = crypto.randomUUID();
	tickets.set(ticket, { env, expires: now + 120_000 });
	return ticket;
}

export function redeemTicket(ticket: string, now = Date.now()): string | null {
	const entry = tickets.get(ticket);
	tickets.delete(ticket);
	return entry && entry.expires > now ? entry.env : null;
}

/** An origin URL as https, the form the host's token-based git helper reads. */
export function httpsCloneUrl(origin: string): string | null {
	const url = origin.trim();
	const scp = url.match(/^(?:ssh:\/\/)?git@([^:/]+)[:/](.+)$/);
	if (scp) return `https://${scp[1]}/${scp[2]}`;
	return /^https:\/\//.test(url) ? url : null;
}

/**
 * The `origin` url a git config file names, or null - what `git remote
 * get-url origin` prints, read without spawning git (a spawn from Odin's main
 * process can hold it for a second on a busy Mac, and listing every repo
 * spawned one per repo).
 */
export function originFromGitConfig(config: string): string | null {
	let inOrigin = false;
	for (const raw of config.split("\n")) {
		const line = raw.trim();
		if (line.startsWith("[")) {
			inOrigin = /^\[remote\s+"origin"\]/.test(line);
			continue;
		}
		const url = inOrigin ? line.match(/^url\s*=\s*(.+)$/) : null;
		if (url?.[1]) return url[1].trim().replace(/^"(.*)"$/, "$1");
	}
	return null;
}

/** A Claude sign-in for the host; `id` tells the host a new one arrived. */
export interface ClaudeLogin {
	refreshToken: string;
	scopes: string;
	id: string;
}

/** The sign-in out of Claude's saved credentials JSON, or null. */
export function parseClaudeLogin(
	saved: string,
	id: string,
): ClaudeLogin | null {
	try {
		const oauth = JSON.parse(saved).claudeAiOauth;
		if (typeof oauth?.refreshToken !== "string") return null;
		return {
			refreshToken: oauth.refreshToken,
			scopes: (oauth.scopes ?? []).join(" "),
			id,
		};
	} catch {
		return null;
	}
}

/**
 * Laptop files the prompt names (a screenshot, an attachment) don't exist on
 * the host. Each one that exists here is copied to ~/.odin/files there, and
 * the prompt names the copy instead.
 */
export function hostFiles(
	prompt: string,
	user: string,
	isFile: (path: string) => boolean,
	prefix = "",
): { prompt: string; files: RemoteFile[] } {
	const files: RemoteFile[] = [];
	const copies = new Map<string, string>();
	// A path runs to the end of its line (or a NUL, which filesToHost puts
	// between paths), a quote or a ">". Finder names often hold spaces and
	// "(1)", so the longest run that is a file wins: cut at each space from
	// the right, with and without trailing punctuation, until one is.
	const start = /\/(?:Users|home|private|tmp|var)\//g;
	let end = 0;
	for (const match of prompt.matchAll(start)) {
		if (match.index < end) continue;
		const run = prompt
			.slice(match.index)
			.match(/^(?:\\.|[^\r\n\0"'`>\\])+/)?.[0];
		if (!run) continue;
		for (let cut = run.length; cut > 0; cut = run.lastIndexOf(" ", cut - 1)) {
			const whole = run.slice(0, cut).replace(/(?<!\\)\s+$/, "");
			const raw = [whole, whole.replace(/(?<!\\)[.,;:)\]]+$/, "")].find(
				// A shell-escaped path (a drop into a terminal) names the file unescaped.
				(path) => path && isFile(path.replace(/\\(.)/g, "$1")),
			);
			if (!raw) continue;
			const local = raw.replace(/\\(.)/g, "$1");
			if (!copies.has(raw)) {
				const name = (local.split("/").pop() ?? "").replace(/\s+/g, "-");
				const remote = `.odin/files/${prefix}${files.length}-${name}`;
				files.push({ local, remote });
				copies.set(raw, `${hostHome(user)}/${remote}`);
			}
			end = match.index + raw.length;
			break;
		}
	}
	let out = prompt;
	// Longest first, so a path that starts another one is not cut short.
	for (const [raw, copy] of [...copies].sort(
		(a, b) => b[0].length - a[0].length,
	))
		out = out.replaceAll(raw, copy);
	return { prompt: out, files };
}

/** What the agent on the host needs to know that its prompt assumes otherwise. */
export function hostNote(spec: {
	user: string;
	name: string;
	repoName: string | null;
	pane: string;
	/** Clone URLs of the repos Odin knows, for a task with no repo. */
	known?: string[];
	/** How I write (voice-profile voiceText), so host drafts sound like me without a fetch. */
	voiceGuide?: string;
}): string {
	const repos = `${hostHome(spec.user)}/repos`;
	return [
		"",
		`You run on ${spec.name}, a Linux server, not on my computer. Odin answers at http://127.0.0.1:$ODIN_PORT as usual, but its worktree action and its Shell work on my computer, so don't use them from here: make worktrees yourself, as below.`,
		// A host has no claude.ai sign-in for the Slack plugin, and a session sent the user an OAuth link instead.
		'To search or read Slack, Jira, GitHub or Notion when your own tools for it are missing or not signed in, go through Odin\'s connection, which already holds my sign-in: `curl -s http://127.0.0.1:$ODIN_PORT/odin --data-urlencode action=service --data-urlencode service=<slack|jira|github|notion> --data-urlencode "path=<API path, e.g. search.messages?query=...>"`. Never send me a sign-in link for them. To search or read my Gmail, use the same call with service=gmail and "path=<a Gmail search, e.g. from:x newer_than:7d>" (read-only, every profile; profile=<name or address> for one): it runs on my computer, so never read an app password out of ~/.config/odin.json.',
		"A fenced block whose first line starts with `!` runs here, on this server, in your session. A command I must run on my computer instead (a login, a file on my Mac, an app there) goes in its own fenced block whose first line starts with `!local `, e.g. `!local open ~/Downloads`: Odin shows a Run on my computer button that runs it in my Shell there. When it ends, its output and exit code come back to you here as my next message.",
		"A file you made here that I want on my computer (a CSV, a report, a log, an image) goes in its own fenced block whose first line is `!download <absolute path on this server>`, e.g. `!download /home/me/out/users.csv`: Odin shows a Download button that copies it to my Downloads folder. Offer one whenever you hand me a file, and never tell me to copy a file off this server myself.",
		"Whenever you start an app with a screen here on a virtual X display (an Electron app, say), share that display as soon as its window is up, without being asked: a VNC server on this server's localhost only, with a password, then a fenced block whose first line is `!view <port> <password>` in your next reply. Odin opens it in this session's drawer on my computer by itself, so I can watch what you do in it, and keeps a View on my computer button for later.",
		"When you start a server here that I should open in a browser (a dev server, a preview, docs), bind it to this server's localhost only and give me a fenced block whose first line is `!port <port>`, or `!port <port> <path>` for a page other than the root, e.g. `!port 4001 /docs`: Odin shows an Open on my computer button that tunnels that port to my computer and opens the page there. Never tell me to open this server's localhost address myself.",
		"Try a `!local` command first when something blocks you here. When one or two of them can't get it done - the work needs my computer turn after turn (an app or sign-in only there, files on my Mac you must keep editing, a tool this server lacks) - don't tell me to paste a prompt into Claude Code on my Mac. Make an action item that starts with \"Move this session to my computer\" and says in a few words what needs it: Odin puts a Move button on it that brings this conversation and your code to my computer and resumes it there.",
		// A rule like "after the merge, pull main in /Users/.../repo" can't run
		// here, and a session that made it an item parked a merged PR in Needs
		// you instead of Final Review.
		"A rule step that acts on my computer but doesn't block the work (pulling a checkout there after a merge, cleaning up a folder) is not an action item: say in one line above the section that it is left for my computer, and still end with ACTION ITEMS: none when nothing else needs me.",
		spec.repoName
			? `Your worktree of ${spec.repoName} is the folder you start in, on branch ${sessionBranch(spec.pane)}. ${BRANCH_RENAME_RULE} Push it and open the PR from here with gh. If that folder is not a git repository, clone the repo into ${repos} yourself.`
			: [
					`No repo was picked for this task: pick the one it is about. Clone it with git clone <url> ${repos}/<name> (skip that if it is already there), then git -C ${repos}/<name> worktree add -b ${sessionBranch(spec.pane)} ${repos}/<name>/.worktrees/${worktreeDir(spec.pane)} origin/HEAD, and work there. ${BRANCH_RENAME_RULE}`,
					...(spec.known?.length
						? [
								"The repos on my computer:",
								...spec.known.map((url) => `- ${url}`),
							]
						: []),
				].join("\n"),
		"git and gh are signed in to GitHub with my account.",
		"This server's CPU may be ARM: check `uname -m` before you download a binary or a build for it (aarch64 takes the arm64 one). Odin's host setup installs ffmpeg, and Node 22 ahead of an older node on your PATH.",
		// The laptop delivers this with a SessionStart hook ($ODIN_HOME_DIR/hooks/shell-rule.sh)
		// that the host never has, so a host session would draft in its own voice and keep
		// corrections out of Settings.
		voiceRuleWith(spec.voiceGuide ?? ""),
		// Same hook, same gap: the host sends /odin on to Odin on my computer.
		ODIN_TASK_RULE,
		// And /github/attach: the upload runs in Odin's browser on my computer.
		PR_SCREENSHOT_RULE,
		// And /browser/*: the page is in Odin's browser on my computer.
		BROWSER_RULE,
		// And the host stops an idle Claude too: its schedule goes with it.
		SCHEDULE_RULE,
	].join("\n");
}

/** A clone URL's repo name: https://github.com/o/odin.git -> odin. */
export const repoNameOf = (url: string) =>
	url
		.replace(/\/+$/, "")
		.split("/")
		.pop()
		?.replace(/\.git$/, "") || null;

/** The main checkout a session worktree path belongs to: <repo>/.worktrees/<name>. */
export const mainCheckoutOf = (path: string) =>
	path.replace(/\/\.worktrees\/[^/]+\/?$/, "");
