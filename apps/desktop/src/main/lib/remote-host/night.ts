/**
 * The Night Agent on the remote host, so it runs with the laptop closed.
 *
 * While the laptop is awake, Odin ranks tonight's tasks as it always has and
 * sends the host a plan: the window as absolute times, the cap, and each task
 * as a ready-to-run session script. A runner on the host (a systemd timer,
 * every minute, as the user's own Linux user) starts them one at a time in tmux, each
 * once the last one's turn ended (the turn-end hook's marker), and only while
 * the host has room for one more (the rule the laptop applies before a launch
 * there, in launch-gate.ts). When the laptop wakes, Odin reads what the host
 * started and puts those sessions on the board.
 *
 * So a laptop closed for days still has nights: a plan covers the next few
 * windows (`nights`), the runner keeps each night's starts apart, and every
 * start goes in an append-only ledger (ran.jsonl) first, so no key ever runs
 * twice. When the laptop's queue runs out, the host fills the night itself,
 * once: it lists the Slack messages you marked :eyes: through its own service,
 * a read-only Claude only orders them, and each runs from a template the
 * laptop sent (`fallback`). A plan stops at `until`, so a host you switched
 * away from goes quiet on its own.
 */
import { NIGHT_TASK_PLACEHOLDER } from "shared/away-tasks";
import { MIN_HOST_FREE_MEMORY_SHARE } from "shared/launch-gate";
import type { Client } from "ssh2";
import type { Host } from "./host-base";
import { sh } from "./session";
import { runOnHost } from "./ssh";

/** The placeholder a task's run script names its secrets dir by. */
export const SECRETS_DIR_PLACEHOLDER = "__ODIN_SECRETS_DIR__";
/** The fallback template's session id; the runner puts a fresh one in its place. */
export const NIGHT_PANE_PLACEHOLDER = "0dinpane-0000-4000-8000-000000000000";
/** Where the fallback template's prompt, base64, goes in its script. */
export const NIGHT_PROMPT_B64_PLACEHOLDER = "__ODIN_PROMPT_B64__";
/** Where a picked message goes in the fallback template's prompt. */
export { NIGHT_TASK_PLACEHOLDER } from "shared/away-tasks";

export interface NightTask {
	key: string;
	title: string;
	sessionId: string;
	/** runScript() output with the secrets dir as SECRETS_DIR_PLACEHOLDER. */
	script: string;
}

/** What the host needs to fill a night with no laptop: a session template and the ranking words. */
export interface NightFallback {
	/** runScript() of a no-repo session, its id NIGHT_PANE_PLACEHOLDER and its prompt NIGHT_PROMPT_B64_PLACEHOLDER. */
	script: string;
	/** That session's prompt, with NIGHT_TASK_PLACEHOLDER where the message goes. */
	prompt: string;
	/** Your sort words and the Night Agent ones, which the ranking obeys. */
	rank: string;
}

export interface NightPlan {
	/** Changes with every plan, so the host knows a new night from a resend. */
	id: string;
	/** The window, as epoch seconds - the host's clock and timezone don't matter. */
	from: number;
	to: number;
	cap: number;
	tasks: NightTask[];
	/** Tonight's window and the next ones, as this computer's clock puts them (so a clock change is right). */
	nights?: { from: number; to: number }[];
	/** Epoch seconds the plan stops at, so a host this computer stopped sending to goes quiet. */
	until?: number;
	/** Keys that never start: done, dismissed, started on any host. */
	exclude?: string[];
	fallback?: NightFallback;
}

/** A window that opened on the host with no plan for it, epoch seconds. */
export interface NightMissed {
	night: number;
	at: number;
}

export interface NightStarted {
	key: string;
	title: string;
	sessionId: string;
	at: number;
	/** The message's link, for a row the host picked itself. */
	url?: string;
	/** true: the host picked it, with no row of the laptop's behind it. */
	picked?: boolean;
	/** true: the phone started it on the host with the laptop closed (away.ts), not the night. */
	away?: boolean;
}

/** An automation's run the host's runner started with this computer away (away.ts pushSchedules). */
export interface ScheduledRun {
	/** auto:<automation id>:<run time>. */
	key: string;
	/** The automation's id. */
	schedule: string;
	/** The run time it was due at, epoch seconds. */
	slot: number;
	title: string;
	sessionId: string;
	at: number;
}

export const NIGHT_RUNNER_PY = `import base64, json, os, re, shutil, subprocess, tempfile, time, urllib.parse, urllib.request, uuid

HOME = os.path.expanduser("~/.odin/night")
PLAN, STATE = HOME + "/plan.json", HOME + "/state.json"
MISSED, LEDGER = HOME + "/missed.json", HOME + "/ran.jsonl"
# Tasks the phone may start here with the laptop closed (away.ts).
AWAY = HOME + "/away.json"
BOARD = HOME + "/board.json"
ADDED = HOME + "/added.jsonl"
# Automations the laptop handed over (schedules.json), and who took each run.
SCHEDULES = HOME + "/schedules.json"
SCHEDULED = HOME + "/scheduled.jsonl"
# A run waits this long for the laptop, which checks twice a minute, to take it first.
CLAIM_WAIT = 90
# A run this late is skipped, as the laptop skips one that came due while Odin was shut.
LATE = 600
DAY = 86400
PANE = "${NIGHT_PANE_PLACEHOLDER}"
PROMPT_B64 = "${NIGHT_PROMPT_B64_PLACEHOLDER}"
TASK = "${NIGHT_TASK_PLACEHOLDER}"
# Only these become a session the host picked itself: a Slack message's key.
PICKED_KEY = re.compile(r"^slack:[CDG][A-Z0-9]+:[0-9]+[.][0-9]+$")
# A message marked longer ago than this is left for the laptop's own list.
PICK_DAYS = 14
# The share of its memory this host must have free before one more session
# starts here: the same share the laptop waits for before a launch to it.
MIN_FREE_SHARE = ${MIN_HOST_FREE_MEMORY_SHARE}


def load(path, default):
    try:
        with open(path) as f:
            return json.load(f)
    except Exception:
        return default


def read(path):
    try:
        with open(path) as f:
            return f.read()
    except OSError:
        return ""


def kb(meminfo, field):
    for line in meminfo.splitlines():
        if line.startswith(field + ":"):
            try:
                return int(line.split()[1])
            except (IndexError, ValueError):
                return None
    return None


def memory_hold(meminfo):
    """Why this host is too short of memory for one more session, or None: the laptop's own launch gate."""
    total, free = kb(meminfo, "MemTotal"), kb(meminfo, "MemAvailable")
    if total and free is not None and free < total * MIN_FREE_SHARE:
        return "has %.1f GB free" % (free / 1048576)
    return None


def hold_reason(meminfo, loadavg, cores):
    """Why this host can't take a session now, or None. Numbers that can't be read don't hold it."""
    reason = memory_hold(meminfo)
    if reason:
        return reason
    try:
        load1 = float(loadavg.split()[0])
    except (IndexError, ValueError):
        return None
    if cores and load1 > cores:
        return "is busy (load %.1f on %d cores)" % (load1, cores)
    return None


def session_name(session):
    return "odin-" + "".join(c if c.isalnum() or c in "_-" else "-" for c in session)[:60]


def alive(session):
    return subprocess.run(["tmux", "has-session", "-t", session_name(session)], capture_output=True).returncode == 0


def missed_night(plan, now):
    """The start of the window open now when the plan is for an earlier night, or None.

    The window repeats daily, so last night's plan says when tonight's opens."""
    days = int((now - plan["from"]) // DAY)
    if days < 1:
        return None
    start = plan["from"] + days * DAY
    return start if now < plan["to"] + days * DAY else None


def note_missed(plan, now):
    """Records a window that opened with no plan for it, once, so the laptop can say why nothing ran."""
    night = missed_night(plan, now)
    if night is None:
        return
    missed = load(MISSED, [])
    if any(m.get("night") == night for m in missed):
        return
    print("the window opened with no plan for tonight: the last plan is for an earlier night")
    missed = (missed + [{"night": night, "at": now}])[-14:]
    with open(MISSED + ".new", "w") as f:
        json.dump(missed, f)
    os.replace(MISSED + ".new", MISSED)


def save(path, data):
    with open(path + ".new", "w") as f:
        json.dump(data, f)
    os.replace(path + ".new", path)


def nights_of(plan):
    return plan.get("nights") or [{"from": plan["from"], "to": plan["to"]}]


def night_now(plan, now):
    """The plan's window open now, or None."""
    return next((n for n in nights_of(plan) if n["from"] <= now < n["to"]), None)


def ledger():
    """Every start, across nights and plans. A torn last line (a crash mid-write) is skipped."""
    rows = []
    try:
        with open(LEDGER) as f:
            for line in f:
                try:
                    rows.append(json.loads(line))
                except ValueError:
                    pass
    except OSError:
        pass
    return rows


def record(row):
    """Appends a start to the ledger, on disk before the session starts."""
    os.makedirs(HOME, exist_ok=True)
    with open(LEDGER, "ab+") as f:
        # A line torn by a crash gets its own line ended, so this row stays whole.
        f.seek(0, os.SEEK_END)
        if f.tell():
            f.seek(-1, os.SEEK_END)
            if f.read(1) != b"\\n":
                f.write(b"\\n")
        f.write(json.dumps(row).encode() + b"\\n")
        f.flush()
        os.fsync(f.fileno())


def night_state(state, plan, night):
    """This night's starts, kept apart from other nights' so a plan rolls over to the next."""
    if "started" in state:
        # Kept by a runner from before nights had their own state.
        state = {"nights": {str(int(state.get("night") or 0)): {"started": state["started"]}}}
    nights = state.setdefault("nights", {})
    for key in sorted(nights, key=float)[:-14]:
        del nights[key]
    state["plan"] = plan["id"]
    return state, nights.setdefault(str(int(night["from"])), {"started": []})


def service(path):
    """A Slack API call through this user's own Odin service on the host, which holds the token."""
    port = 40000 + (os.getuid() % 10000) * 2
    body = urllib.parse.urlencode({"action": "service", "service": "slack", "path": path}).encode()
    raw = urllib.request.urlopen("http://127.0.0.1:%d/odin" % port, body, timeout=30).read().decode("utf-8", "replace")
    return json.loads(raw[raw.find("{"):])


def marked(now):
    """The Slack messages you marked :eyes: lately, as the board keys them."""
    me = service("auth.test").get("user_id")
    got = service("reactions.list?limit=100&full=true")
    if not me or not got.get("ok"):
        raise RuntimeError("Slack said %s" % got.get("error"))
    out = []
    for item in got.get("items", []):
        m = item.get("message") or {}
        # reactions.list holds every message I reacted to with any emoji: the :eyes: must be mine, not a colleague's.
        if item.get("type") != "message" or not any(
                r.get("name") == "eyes" and me in (r.get("users") or []) for r in m.get("reactions", [])):
            continue
        if now - float(m.get("ts") or 0) > PICK_DAYS * DAY:
            continue
        # Slack's <url|label> links read as the bare url.
        text = re.sub(r"<([^|>]+)[|][^>]*>", r"<\\1>", " ".join((m.get("text") or "").split()))
        out.append({"key": "slack:%s:%s" % (item.get("channel"), m.get("ts")),
                    "title": text[:120] or "A Slack message", "text": text,
                    "url": m.get("permalink") or ""})
    return out


def claude():
    for path in (os.path.expanduser("~/.local/bin/claude"), shutil.which("claude")):
        if path and os.path.exists(path):
            return path
    return None


def rank(cands, words):
    """The candidates' keys in the order a read-only Claude puts them; None when it can't."""
    exe = claude()
    if not exe or not cands:
        return None
    prompt = (json.dumps(cands) + chr(10) * 2 +
              "These Slack messages wait for me. Order them for an agent that works on them one by one tonight while I'm away: "
              "most actionable and urgent first, and leave out any that look already handled (you may read their threads). "
              "Answer with only a JSON array of keys, each taken from the list." +
              (chr(10) * 2 + "My instructions for the ranking:" + chr(10) + words if words else ""))
    # Read-only: no shell, no files, and every tool not named here is refused, not asked about.
    out = subprocess.run([exe, "-p", "--output-format", "json", "--permission-mode", "dontAsk", "--tools", "ToolSearch",
                          "--allowedTools", "mcp__claude_ai_Slack__slack_read_thread"],
                         input=prompt, capture_output=True, text=True, timeout=900,
                         env={"HOME": os.path.expanduser("~"), "USER": os.environ.get("USER", ""), "PATH": "/usr/bin:/bin"})
    found = re.search(r"[[].*[]]", json.loads(out.stdout).get("result") or "", re.S)
    return json.loads(found.group(0)) if found else None


def picked_tasks(plan, skip, now):
    """The night's own picks when the laptop's queue ran out: listed here, ordered by Claude, never anything else."""
    fb = plan.get("fallback")
    if not fb:
        return []
    cands = [c for c in marked(now) if PICKED_KEY.match(c["key"]) and c["key"] not in skip]
    by_key = {c["key"]: c for c in cands}
    order = list(by_key)
    try:
        ranked = rank(cands, fb.get("rank") or "")
        # Only what the ranking kept: a key it left out is one the instructions rule out.
        if ranked is not None:
            order = list(dict.fromkeys(k for k in ranked if k in by_key))
    except Exception as e:
        print("ranking failed, so the list's own order: %s" % e)
    tasks = []
    for key in order:
        c, sid = by_key[key], str(uuid.uuid4())
        # The whole message, not the title: a title cut at 120 characters can end mid-link.
        text = (c.get("text") or c["title"]) + chr(10) * 2 + c["url"] + chr(10) * 2 + (
            "A Slack message I marked :eyes:, which the Night Agent on the host picked while my computer was away. "
            "Read its thread with Odin's Slack connection, then do what it asks of me. If it is already handled, stop.")
        prompt = fb["prompt"].replace(TASK, text).replace(PANE, sid).replace(PANE[:8], sid[:8])
        script = (fb["script"].replace(PROMPT_B64, base64.b64encode(prompt.encode()).decode())
                  .replace(PANE, sid).replace(PANE[:8], sid[:8]))
        tasks.append({"key": key, "title": c["title"], "url": c["url"], "sessionId": sid, "script": script, "picked": True})
    return tasks


def main():
    plan = load(PLAN, None)
    now = time.time()
    if not plan or now >= plan.get("until", float("inf")):
        return
    night = night_now(plan, now)
    if not night:
        if now >= max(n["to"] for n in nights_of(plan)):
            note_missed(plan, now)
        return
    state, tonight = night_state(load(STATE, {}), plan, night)
    started = tonight["started"]
    if len(started) >= plan["cap"]:
        return
    if started:
        last = started[-1]["sessionId"]
        if alive(last) and not os.path.exists(HOME + "/stopped/" + last):
            return
    # The schedule ledger too: the laptop claims there each Slack message it starts a session on,
    # so a message auto-started here after the plan was sent is not picked again tonight.
    skip = ({r.get("key") for r in ledger()} | {r.get("key") for r in jsonl(SCHEDULED)}
            | set(plan.get("exclude") or []) | {s["key"] for s in started})
    task = next((t for t in plan["tasks"] if t["key"] not in skip), None)
    if not task:
        if "picked" not in tonight:
            # Once a night: a failed list is tried again next minute, a failed ranking is not.
            try:
                tonight["picked"] = picked_tasks(plan, skip, now)
            except Exception as e:
                print("couldn't list tonight's own picks: %s" % e)
                return
            save(STATE, state)
            if tonight["picked"]:
                print("the laptop's queue is done: picked %d marked Slack messages here" % len(tonight["picked"]))
        task = next((t for t in tonight["picked"] if t["key"] not in skip), None)
    if not task:
        return
    # The sessions already on this host (panes that keep working while the
    # laptop is away, the last task) share its memory with this one. One more
    # while it is short has frozen the host and every session on it; the
    # timer brings the runner back in a minute to look again.
    reason = hold_reason(read("/proc/meminfo"), read("/proc/loadavg"), os.cpu_count())
    if reason:
        print("holding " + task["title"] + ": this host " + reason)
        return
    row = {"key": task["key"], "title": task["title"], "sessionId": task["sessionId"], "at": now, "night": night["from"]}
    if task.get("picked"):
        row.update({"url": task.get("url", ""), "picked": True})
    started.append(row)
    save(STATE, state)
    launch(task, row)


def launch(task, row):
    """Starts a task's session in tmux. In the ledger before the start: a crash between the two never starts it twice."""
    record(row)
    start_session(task["script"], task["sessionId"])


def start_session(script, session):
    secrets = tempfile.mkdtemp(prefix="odin.", dir="/dev/shm")
    shutil.copyfile(HOME + "/env", secrets + "/env")
    os.chmod(secrets + "/env", 0o600)
    with open(secrets + "/run.sh", "w") as f:
        f.write(script.replace("${SECRETS_DIR_PLACEHOLDER}", secrets))
    subprocess.run(["tmux", "new-session", "-d", "-s", session_name(session), "bash " + secrets + "/run.sh"], check=True)


def take(row):
    """
    Puts a run in the schedule ledger unless that run (its key: the automation
    and its minute) is there already. True when this caller took it. The
    laptop takes a run here before it starts one, so a run starts once.
    """
    import fcntl
    os.makedirs(HOME, exist_ok=True)
    with open(SCHEDULED + ".lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        rows = jsonl(SCHEDULED)
        if any(r.get("key") == row["key"] for r in rows):
            return False
        rows = (rows + [row])[-2000:]
        with open(SCHEDULED + ".new", "w") as f:
            f.write("".join(json.dumps(r) + chr(10) for r in rows))
            f.flush()
            os.fsync(f.fileno())
        os.replace(SCHEDULED + ".new", SCHEDULED)
        return True


def run_key(schedule, slot):
    return "auto:%s:%d" % (schedule, slot)


def run_schedules(now=None):
    """
    Starts an automation's run the laptop didn't take (asleep or shut): each
    one's latest run time that is at least CLAIM_WAIT old and under LATE, in
    the session the laptop built for it, a fresh id in place of the placeholder.
    """
    now = now or time.time()
    data = load(SCHEDULES, None)
    if not isinstance(data, dict) or now >= data.get("until", 0):
        return
    for s in data.get("schedules", []):
        due = [a for a in s.get("at", []) if a + CLAIM_WAIT <= now < a + LATE]
        if not due:
            continue
        slot = max(due)
        key = run_key(s["key"], slot)
        if any(r.get("key") == key for r in jsonl(SCHEDULED)):
            continue
        reason = hold_reason(read("/proc/meminfo"), read("/proc/loadavg"), os.cpu_count())
        if reason:
            print("holding " + s["title"] + ": this host " + reason)
            return
        sid = str(uuid.uuid4())
        if not take({"key": key, "schedule": s["key"], "slot": slot, "title": s["title"], "sessionId": sid, "at": now}):
            continue
        prompt = s["prompt"].replace(PANE, sid).replace(PANE[:8], sid[:8])
        script = (s["script"].replace(PROMPT_B64, base64.b64encode(prompt.encode()).decode())
                  .replace(PANE, sid).replace(PANE[:8], sid[:8]))
        start_session(script, sid)


def claim(key, now=None):
    """The laptop's run of an automation, or its session on a Slack message: prints taken, or already when the host started it."""
    if any(r.get("key") == key for r in ledger()):
        print("already")
        return 0
    print("taken" if take({"key": key, "at": now or time.time(), "claimed": True}) else "already")
    return 0


def jsonl(path):
    try:
        with open(path) as f:
            lines = f.read().splitlines()
    except OSError:
        return []
    rows = []
    for line in lines:
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if isinstance(row, dict):
            rows.append(row)
    return rows


def board_task(away, key):
    """
    A row the host fetched itself (phone/host/feeds), started in the template
    the laptop sent: the row's own title and text go in its prompt, base64 in
    the script, and nothing else changes. None when either is missing.
    """
    tpl = away.get("template")
    rows = load(BOARD, [])
    row = next((r for r in rows if isinstance(r, dict) and r.get("key") == key), None) if isinstance(rows, list) else None
    if not row:
        # A task typed on the phone a moment ago, before the board's next fetch.
        row = next((r for r in jsonl(ADDED) if r.get("key") == key), None)
    if not isinstance(tpl, dict) or not row:
        return None
    sid = str(uuid.uuid4())
    prompt = tpl["prompt"].replace(TASK, row.get("text") or row.get("title") or key).replace(PANE, sid).replace(PANE[:8], sid[:8])
    script = (tpl["script"].replace(PROMPT_B64, base64.b64encode(prompt.encode()).decode())
              .replace(PANE, sid).replace(PANE[:8], sid[:8]))
    return {"key": key, "title": row.get("title") or key, "sessionId": sid, "script": script}


def start_away(key, now=None):
    """
    The phone's Start on a task the laptop sent (away.json) or one the host
    fetched itself (board.json), with the laptop closed. Prints the session id. Exits 4 when the task isn't in the list or
    the list expired, 6 when the host has no room, with the reason. A task
    already started here prints its session again.
    """
    now = now or time.time()
    away = load(AWAY, None)
    if not isinstance(away, dict) or now >= away.get("until", 0):
        return 4
    task = next((t for t in away.get("tasks", []) if t.get("key") == key), None) or board_task(away, key)
    if not task:
        return 4
    import fcntl
    os.makedirs(HOME, exist_ok=True)
    # Two taps on Start at once: the second waits here and finds the first's start.
    with open(LEDGER + ".lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        ran = next((r for r in ledger() if r.get("key") == key), None)
        if ran:
            print(ran["sessionId"])
            return 0
        # A Start a person tapped waits only for memory, as the laptop's launch does:
        # a host busy for hours would refuse every tap on its CPU load.
        reason = memory_hold(read("/proc/meminfo"))
        if reason:
            print("this host " + reason)
            return 6
        launch(task, {"key": key, "title": task["title"], "sessionId": task["sessionId"], "at": now, "away": True})
    print(task["sessionId"])
    return 0


if __name__ == "__main__":
    import sys
    if len(sys.argv) == 3 and sys.argv[1] == "start":
        sys.exit(start_away(sys.argv[2]))
    if len(sys.argv) == 3 and sys.argv[1] == "claim":
        sys.exit(claim(sys.argv[2]))
    try:
        run_schedules()
    except Exception as e:
        print("automations: %s" % e)
    main()
`;

/** A host user's runner unit, without .service or .timer. */
const nightUnit = (user: string) => `/etc/systemd/system/odin-night-${user}`;

/**
 * Root's part: a host user's runner and its timer, as that user. KillMode=process
 * keeps the tmux server it starts alive after the run ends. Replaces the one
 * runner from when users shared a login, when it ran as this user.
 */
export function nightInstallScript(user: string): string {
	const unit = [
		"[Unit]",
		"Description=Odin Night Agent runner",
		"[Service]",
		"Type=oneshot",
		`User=${user}`,
		"KillMode=process",
		"ExecStart=/usr/bin/python3 /usr/local/lib/odin/night-runner.py",
	];
	const timer = [
		"[Unit]",
		"Description=Odin Night Agent, every minute",
		"[Timer]",
		"OnBootSec=60",
		"OnUnitActiveSec=60",
		"AccuracySec=5",
		"[Install]",
		"WantedBy=timers.target",
	];
	return [
		"command -v systemctl >/dev/null || exit 0",
		`if grep -qx ${sh(`User=${user}`)} /etc/systemd/system/odin-night.service 2>/dev/null; then systemctl disable --now odin-night.timer >/dev/null 2>&1; rm -f /etc/systemd/system/odin-night.service /etc/systemd/system/odin-night.timer; fi`,
		"install -d -m 755 /usr/local/lib/odin",
		`printf %s '${Buffer.from(NIGHT_RUNNER_PY).toString("base64")}' | base64 -d > /usr/local/lib/odin/night-runner.py`,
		`printf '%s\\n' ${unit.map(sh).join(" ")} > ${nightUnit(user)}.service`,
		`printf '%s\\n' ${timer.map(sh).join(" ")} > ${nightUnit(user)}.timer`,
		`systemctl daemon-reload && systemctl enable --now odin-night-${user}.timer >/dev/null 2>&1`,
	].join("\n");
}

/**
 * Installs this user's runner and its every-minute timer when the host has
 * none, or has an older runner. Root's part goes through an administrator's
 * AWS sign-in. The Night Agent and automations (away.ts) both need it.
 */
export async function ensureNightRunner(
	client: Client,
	host: Host,
): Promise<void> {
	const installed = await runOnHost(
		client,
		`[ -f ${nightUnit(host.user)}.timer ] && cmp -s /usr/local/lib/odin/night-runner.py - && echo yes; true`,
		NIGHT_RUNNER_PY,
	);
	if (installed === "yes") return;
	if (!host.hasRoot)
		throw new Error(
			`Running tasks on ${host.name || host.instanceId} with this computer away needs root there: ${host.adminHelp}`,
		);
	try {
		const admin = await host.asAdmin().connect();
		await runOnHost(
			admin,
			`sudo -n bash -c ${sh(nightInstallScript(host.user))}`,
		).finally(() => admin.end());
	} catch (error) {
		throw new Error(
			`The night runner isn't installed on the host for ${host.user}, and installing it failed: ${host.adminHelp} (${error instanceof Error ? error.message : String(error)})`,
		);
	}
}

/**
 * Sends tonight's plan and the secrets its sessions start with. Installs the
 * runner when the host has none. Plan and secrets are the login user's files,
 * mode 0600, written over SSH stdin.
 */
export async function pushNightPlan(
	host: Host,
	plan: NightPlan,
	secrets: string,
	files: { local: string; remote: string }[],
): Promise<void> {
	const client = await host.connect();
	try {
		await ensureNightRunner(client, host);
		const write = (path: string) =>
			`umask 077; mkdir -p ~/.odin/night/stopped && cat > ~/.odin/night/${path}.new && mv ~/.odin/night/${path}.new ~/.odin/night/${path}`;
		await runOnHost(client, write("env"), secrets);
		if (files.length) {
			await runOnHost(client, "mkdir -p ~/.odin/files");
			const sftp = await new Promise<import("ssh2").SFTPWrapper>(
				(resolve, reject) =>
					client.sftp((err, s) => (err ? reject(err) : resolve(s))),
			);
			for (const file of files)
				await new Promise<void>((resolve) =>
					sftp.fastPut(file.local, file.remote, () => resolve()),
				);
		}
		await runOnHost(client, write("plan.json"), JSON.stringify(plan));
	} finally {
		client.end();
	}
}

/**
 * What the host's runner started for the current plan, oldest first; which
 * night its plan is for; and the windows that opened there with no plan.
 */
export async function readNightStarted(host: Host): Promise<{
	started: NightStarted[];
	planFrom: number | null;
	planUntil: number | null;
	missed: NightMissed[];
	scheduled: ScheduledRun[];
}> {
	const client = await host.connect();
	try {
		const raw = await runOnHost(client, `python3 -c ${sh(READ_NIGHT_PY)}`);
		return parseNightRead(raw);
	} finally {
		client.end();
	}
}

/** Prints the runner's state, its plan's night and its missed windows as one JSON line. */
export const READ_NIGHT_PY = `import json, os
home = os.path.expanduser("~/.odin/night")
def load(name, default):
    try:
        with open(home + "/" + name) as f:
            return json.load(f)
    except Exception:
        return default
def ran():
    rows = []
    try:
        with open(home + "/ran.jsonl") as f:
            for line in f:
                try:
                    rows.append(json.loads(line))
                except ValueError:
                    pass
    except OSError:
        state = load("state.json", {})
        rows = state.get("started") or [r for n in state.get("nights", {}).values() for r in n.get("started", [])]
    return rows[-200:]
def scheduled():
    rows = []
    try:
        with open(home + "/scheduled.jsonl") as f:
            for line in f:
                try:
                    row = json.loads(line)
                except ValueError:
                    continue
                if isinstance(row, dict) and row.get("sessionId"):
                    rows.append(row)
    except OSError:
        pass
    return rows[-100:]
plan = load("plan.json", None)
plan = plan if isinstance(plan, dict) else {}
print(json.dumps({"started": ran(), "planFrom": plan.get("from"), "planUntil": plan.get("until", plan.get("to")), "missed": load("missed.json", []), "scheduled": scheduled()}))
`;

/** Stops a host's nights: the plan goes, the ledger stays. For a host this computer no longer sends plans to. */
export async function clearNightPlan(host: Host): Promise<void> {
	const client = await host.connect();
	try {
		await runOnHost(client, "rm -f ~/.odin/night/plan.json");
	} finally {
		client.end();
	}
}

export function parseNightRead(raw: string): {
	started: NightStarted[];
	planFrom: number | null;
	/** When the host's plan ends: its last night's end. */
	planUntil: number | null;
	missed: NightMissed[];
	scheduled: ScheduledRun[];
} {
	const read = JSON.parse(raw || "{}") as {
		started?: NightStarted[];
		planFrom?: number | null;
		planUntil?: number | null;
		missed?: NightMissed[];
		scheduled?: ScheduledRun[];
	};
	return {
		started: read.started ?? [],
		planFrom: read.planFrom ?? null,
		planUntil: read.planUntil ?? null,
		missed: read.missed ?? [],
		scheduled: read.scheduled ?? [],
	};
}
