import { expect, test } from "bun:test";
import {
	conditionOutcome,
	conditionPrompt,
	hasWatchFor,
	isNewer,
	newReplies,
	restartedWatches,
	resumeWatchPrompt,
	sessionThread,
	startedByYou,
	startedWorking,
	stopWatchPrompt,
	unreadPing,
	unreadPings,
	useReplyWatch,
	watchConditions,
	watchEvent,
	watchingFor,
} from "./ReplyWatch";

const reply = (stamp: string, byMe = false) => ({
	stamp,
	byMe,
	text: null,
	url: null,
});

test("pings only on a new reply from someone else, after the first check", () => {
	const watches = {
		"slack:a": { title: "a", paneId: "p" }, // never checked: baseline only
		"slack:b": { title: "b", paneId: "p", stamp: "1" }, // new reply
		"slack:c": { title: "c", paneId: "p", stamp: "1" }, // nothing new
		"jira:D-1": { title: "d", paneId: "p", stamp: "" }, // first reply ever
		"jira:E-1": { title: "e", paneId: "p", stamp: "1" }, // my own reply
		"pr:u1": { title: "f", paneId: "p" }, // approved before the first check
		"pr:u2": { title: "g", paneId: "p" }, // not approved yet
	};
	expect(
		newReplies(watches, {
			"slack:a": reply("5"),
			"slack:b": reply("2"),
			"slack:c": reply("1"),
			"jira:D-1": reply("x"),
			"jira:E-1": reply("2", true),
			"pr:u1": reply("approved"),
			"pr:u2": reply("", true),
		}).sort(),
	).toEqual(["jira:D-1", "pr:u1", "slack:b"]);
});

test("one toggle watches a session's thread and PR, the next stops both", () => {
	const { toggle } = useReplyWatch.getState();
	const pr = "pr:https://github.com/o/r/pull/1";
	toggle(["jira:A-1", pr], "t", "pane-2");
	expect(useReplyWatch.getState().watches[pr]?.paneId).toBe("pane-2");
	expect(watchEvent(pr)).toBe("Approved");
	expect(watchEvent("jira:A-1")).toBe("New reply");
	toggle([], "", "pane-2");
	expect(
		Object.values(useReplyWatch.getState().watches).some(
			(w) => w.paneId === "pane-2",
		),
	).toBe(false);
});

test("finds the thread a session is about", () => {
	expect(sessionThread({ odinPageId: "C1:1790165128.883119" })).toBe(
		"slack:C1:1790165128.883119",
	);
	expect(
		sessionThread({
			brief:
				"see https://x.slack.com/archives/C0B8/p1790171273871159?thread_ts=1",
		}),
	).toBe("slack:C0B8:1790171273.871159");
	expect(sessionThread({ odinTaskTitle: "CRR-947: Refund" })).toBe(
		"jira:CRR-947",
	);
	expect(
		sessionThread({ odinBrief: "https://a.atlassian.net/browse/BUGT-12 x" }),
	).toBe("jira:BUGT-12");
	expect(sessionThread({ odinTaskTitle: "Fix UTF-8 parsing" })).toBeNull();
});

test("a session with no task fields finds the thread its panel shows", () => {
	expect(
		sessionThread({
			links: [
				null,
				"https://x.slack.com/archives/C03E/p1788333752934919?thread_ts=1787569128.041959&cid=C03E",
			],
		}),
	).toBe("slack:C03E:1787569128.041959");
});

test("a new reply stays on the card until the session is opened", () => {
	const { toggle, setStamps, seen } = useReplyWatch.getState();
	toggle(["slack:C1:1.1"], "t", "pane-1");
	setStamps(
		{ "slack:C1:1.1": "2.2" },
		{ "slack:C1:1.1": "Sounds good" },
		{ "slack:C1:1.1": "https://x.slack.com/archives/C1/p1000001" },
	);
	setStamps({ "slack:C1:1.1": "2.2" });
	const watch = useReplyWatch.getState().watches["slack:C1:1.1"];
	expect(watch?.reply).toBe("Sounds good");
	// Kept for Open once the session is closed.
	expect(watch?.url).toBe("https://x.slack.com/archives/C1/p1000001");
	seen("pane-1");
	expect(
		useReplyWatch.getState().watches["slack:C1:1.1"]?.reply,
	).toBeUndefined();
});

// The bell keeps jiggling until you write in the session, not until you look.
test("a session turning to Working answers its reply; staying Working does not", () => {
	expect(
		startedWorking(
			{
				a: { status: "review" },
				b: { status: "working" },
				c: { status: "idle" },
			},
			{
				a: { status: "working" },
				b: { status: "working" },
				c: { status: "review" },
			},
		),
	).toEqual(["a"]);
});

const said = (
	text: string,
	at = "2026-10-21T10:05:00Z",
	role: "user" | "assistant" = "assistant",
) => ({ role, text, at });
const SINCE = Date.parse("2026-10-21T10:00:00Z");

test("a condition happened when Claude says so on a line of its own", () => {
	expect(
		conditionOutcome(
			[
				said("Checking the deploy now."),
				said("Deploy finished.\n**ODIN PING: HAPPENED** - web-server is live"),
			],
			SINCE,
			"1",
		),
	).toEqual({
		event: "Happened",
		detail: "web-server is live",
		at: Date.parse("2026-10-21T10:05:00Z"),
	});
	expect(
		conditionOutcome(
			[said("ODIN PING: GAVE UP - no access to Datadog")],
			SINCE,
			"1",
		),
	).toEqual({
		event: "Gave up",
		detail: "no access to Datadog",
		at: Date.parse("2026-10-21T10:05:00Z"),
	});
});

test("a condition is not met by the prompt, an old line or a promise", () => {
	const prompt = conditionPrompt("the deploy is done", "1");
	expect(prompt).toContain("the deploy is done");
	expect(prompt).toContain("ODIN PING 1: HAPPENED");
	expect(prompt).toContain("Never widen what you check");
	expect(prompt).toContain("needs re-auth is not a reason to stop");
	expect(prompt).not.toContain("GAVE UP");
	expect(prompt).toContain("create them again before they expire");
	expect(prompt).toContain("once an hour");
	expect(prompt).toContain(
		"If the conversation is compacted, the watch goes on",
	);
	expect(
		conditionOutcome(
			[
				said(prompt, "2026-10-21T10:01:00Z", "user"),
				said(
					"ODIN PING: HAPPENED - from an earlier watch",
					"2026-10-21T09:00:00Z",
				),
				said(
					"I will reply `ODIN PING: HAPPENED - <what I saw>` when it lands.",
				),
				said("ODIN PING: HAPPENED - <what you saw>"),
				said("Still deploying, next check in 5 minutes."),
			],
			SINCE,
			"1",
		),
	).toBeNull();
});

test("Ping me when... keeps the session's other watches and fires once", () => {
	const s = () => useReplyWatch.getState();
	s().toggle(["jira:W-1"], "Deploy", "pane-w");
	s().watchFor("the deploy is done", "Deploy", "pane-w");
	const key = Object.keys(s().watches).find((k) => k.startsWith("when:"));
	expect(key).toBeDefined();
	expect(s().watches["jira:W-1"]?.paneId).toBe("pane-w");
	expect(watchEvent(key ?? "", s().watches[key ?? ""])).toBe("Happened");
	s().fire(key ?? "", { event: "Happened", detail: "", at: 0 });
	expect(s().watches[key ?? ""]?.reply).toBe("the deploy is done");
	expect(s().watches[key ?? ""]?.stamp).toBe("fired");
	// Writing in the session reads it, and a condition that fired is done.
	s().seen("pane-w");
	expect(s().watches[key ?? ""]).toBeUndefined();
	expect(s().watches["jira:W-1"]?.paneId).toBe("pane-w");
	s().stop("pane-w");
});

test("a condition that can happen again pings each time until you stop it", () => {
	const s = () => useReplyWatch.getState();
	s().watchFor("Alex replies to my email", "Quote", "pane-r");
	const key =
		Object.keys(s().watches).find((k) => s().watches[k]?.paneId === "pane-r") ??
		"";
	const start = s().watches[key]?.since ?? 0;
	const at = (ms: number) => new Date(start + ms).toISOString();
	const chat = [said("ODIN PING: NEW - Alex sent the quote", at(1000))];
	const check = () => conditionOutcome(chat, s().watches[key]?.since ?? 0, "1");

	const first = check();
	if (!first) throw new Error("the first reply did not ping");
	s().fire(key, first);
	expect(unreadPing(s().watches, "pane-r")).toBe("New: Alex sent the quote");
	expect(check()).toBeNull();
	// Read, by writing in the session or with its ✕: still watching.
	s().seen("pane-r");
	expect(unreadPing(s().watches, "pane-r")).toBeNull();
	expect(watchingFor(s().watches, "pane-r")).toBe(true);

	chat.push(said("ODIN PING: NEW - Alex lowered the price", at(2000)));
	expect(check()?.detail).toBe("Alex lowered the price");
	s().stopWatchFor("pane-r");
	expect(s().watches[key]).toBeUndefined();
});

test("a ping line with an id is only that watch's", () => {
	const chat = [said("ODIN PING 7: HAPPENED - deployed")];
	expect(conditionOutcome(chat, SINCE, "7")?.event).toBe("Happened");
	expect(conditionOutcome(chat, SINCE, "8")).toBeNull();
});

test("a condition Claude gave up on says so", () => {
	const s = () => useReplyWatch.getState();
	s().watchFor("the edit is done", "Edit", "pane-g");
	const key = Object.keys(s().watches).find(
		(k) => s().watches[k]?.paneId === "pane-g",
	);
	s().fire(key ?? "", { event: "Gave up", detail: "", at: 0 });
	expect(watchEvent(key ?? "", s().watches[key ?? ""])).toBe("Gave up");
	s().stop("pane-g");
});

test("a PR approved before its first check pings once, then not again", () => {
	const pr = "pr:https://github.com/o/r/pull/12";
	const { toggle, add } = useReplyWatch.getState();
	toggle(["jira:A-2"], "t", "pane-12");
	// A PR the session made after Ping me was on joins with no stamp.
	add([pr], "pane-12");
	expect(useReplyWatch.getState().watches[pr]?.stamp).toBeUndefined();
	const activity = { [pr]: reply("approved") };
	expect(newReplies(useReplyWatch.getState().watches, activity)).toEqual([pr]);
	useReplyWatch.getState().setStamps({ [pr]: "approved" });
	expect(newReplies(useReplyWatch.getState().watches, activity)).toEqual([]);
	useReplyWatch.getState().stop("pane-12");
});

test("a Ping me when... watch doesn't pull in the session's PRs or thread", () => {
	const s = () => useReplyWatch.getState();
	s().watchFor("Avigail responds", "Review", "pane-c");
	s().add(["pr:https://github.com/o/r/pull/7", "slack:CR:3.3"], "pane-c");
	expect(s().watches["pr:https://github.com/o/r/pull/7"]).toBeUndefined();
	expect(s().watches["slack:CR:3.3"]).toBeUndefined();
	s().stop("pane-c");
});

test("Ping me on or off leaves a Ping me when... watch running", () => {
	const s = () => useReplyWatch.getState();
	s().watchFor("Avigail responds", "Review", "pane-k");
	const when =
		Object.keys(s().watches).find((k) => k.startsWith("when:")) ?? "";
	// On: the thread joins; the condition stays.
	s().toggle(["slack:CK:4.4"], "Review", "pane-k");
	expect(s().watches["slack:CK:4.4"]?.paneId).toBe("pane-k");
	expect(s().watches[when]?.condition).toBe("Avigail responds");
	// Off: only the thread goes.
	s().toggle([], "", "pane-k");
	expect(s().watches["slack:CK:4.4"]).toBeUndefined();
	expect(s().watches[when]?.condition).toBe("Avigail responds");
	// The pill's Stop ends both.
	s().stop("pane-k");
	expect(s().watches[when]).toBeUndefined();
});

test("the ✕ on one ping dismisses only that ping", () => {
	const s = () => useReplyWatch.getState();
	s().toggle(["jira:D-1", "slack:CD:2.2"], "Deploy", "pane-d");
	s().setStamps(
		{ "jira:D-1": "r1", "slack:CD:2.2": "r2" },
		{ "jira:D-1": "Looks good", "slack:CD:2.2": "Any news?" },
	);
	s().watchFor("the deploy is done", "Deploy", "pane-d");
	const when =
		Object.keys(s().watches).find((k) => k.startsWith("when:")) ?? "";
	s().fire(when, { event: "Happened", detail: "", at: 0 });
	s().dismiss("jira:D-1");
	expect(s().watches["jira:D-1"]?.reply).toBeUndefined();
	expect(s().watches["jira:D-1"]?.paneId).toBe("pane-d");
	expect(s().watches["slack:CD:2.2"]?.reply).toBe("Any news?");
	expect(s().watches[when]?.reply).toBe("the deploy is done");
	// A fired "Ping me when..." is done once dismissed; the others stay.
	s().dismiss(when);
	expect(s().watches[when]).toBeUndefined();
	expect(s().watches["slack:CD:2.2"]?.reply).toBe("Any news?");
	s().stop("pane-d");
});

test("dismissing a condition watch that has not fired leaves it watching", () => {
	const s = () => useReplyWatch.getState();
	s().watchFor("the edit is done", "Edit", "pane-n");
	const when =
		Object.keys(s().watches).find((k) => s().watches[k]?.paneId === "pane-n") ??
		"";
	s().dismiss(when);
	expect(s().watches[when]?.condition).toBe("the edit is done");
	s().dismiss("no-such-key");
	s().stop("pane-n");
});

test("an unread ping says what fired, so a PR approval doesn't read as a reply", () => {
	const watches = {
		"slack:C1:1.2": { title: "t", paneId: "p", stamp: "1" },
		"pr:https://github.com/o/r/pull/1": {
			title: "t",
			paneId: "p",
			stamp: "approved",
			reply: "Add profile details",
		},
		"slack:C2:3.4": { title: "u", paneId: "q", stamp: "2", reply: "hi" },
	};
	expect(unreadPing(watches, "p")).toBe("Approved: Add profile details");
	expect(unreadPing(watches, "q")).toBe("New reply: hi");
	expect(unreadPing(watches, "r")).toBeNull();
});

test("a session watching for a condition is left uncompacted until it fires", () => {
	const s = () => useReplyWatch.getState();
	s().watchFor("the edit is done", "Edit", "pane-c");
	const key =
		Object.keys(s().watches).find((k) => s().watches[k]?.paneId === "pane-c") ??
		"";
	expect(watchingFor(s().watches, "pane-c")).toBe(true);
	expect(watchingFor(s().watches, "pane-other")).toBe(false);
	s().fire(key, { event: "Happened", detail: "", at: 0 });
	expect(watchingFor(s().watches, "pane-c")).toBe(false);
	s().stop("pane-c");
});

test("a watch is handed back only to a Claude that left and came back", () => {
	const watches = {
		"when:p1:1": {
			title: "t",
			paneId: "p1",
			condition: "the deploy is done",
			since: 1,
		},
		"when:p2:1": {
			title: "t",
			paneId: "p2",
			condition: "CI passes",
			since: 1,
			stamp: "fired",
		},
		"slack:C1:1.1": { title: "t", paneId: "p1" },
	};
	const back = new Map([
		["p1", "t1"],
		["p2", "t1"],
	]);
	// The first look: a Claude already running kept its checks.
	expect(restartedWatches(watches, null, back)).toEqual([]);
	// Still running (an idle stretch): nothing to re-arm.
	expect(restartedWatches(watches, back, new Map(back))).toEqual([]);
	// Gone and back: the pending watch only, not the fired one or a thread.
	expect(restartedWatches(watches, new Map(), back)).toEqual([
		{ paneId: "p1", condition: "the deploy is done", id: "1" },
	]);
	// Restarted between two looks: never seen gone, but its terminal is new.
	expect(
		restartedWatches(watches, back, new Map([...back, ["p1", "t2"]])),
	).toEqual([{ paneId: "p1", condition: "the deploy is done", id: "1" }]);
	const prompt = resumeWatchPrompt("the deploy is done", "1");
	expect(prompt).toContain("This session restarted");
	expect(prompt).toContain(conditionPrompt("the deploy is done", "1"));
});

test("a dismissed reply stays read when a check reads an older stamp", () => {
	const s = () => useReplyWatch.getState();
	const key = "slack:D9:1.1";
	s().toggle([key], "DM", "pane-r");
	s().setStamps({ [key]: "5.5" }, { [key]: "Saving only $34" });
	s().dismiss(key);
	// The inline lookup was rate-limited: the thread's older reply comes back.
	expect(newReplies(s().watches, { [key]: reply("3.3") })).toEqual([]);
	s().setStamps({ [key]: "3.3" });
	expect(s().watches[key]?.stamp).toBe("5.5");
	// Next minute the inline one is back - the same reply, not a new one.
	expect(newReplies(s().watches, { [key]: reply("5.5") })).toEqual([]);
	expect(newReplies(s().watches, { [key]: reply("6.1") })).toEqual([key]);
	s().stop("pane-r");
});

test("isNewer compares Slack ts as numbers and Jira stamps as dates", () => {
	expect(isNewer("10.0", "9.5")).toBe(true);
	expect(isNewer("9.5", "10.0")).toBe(false);
	expect(isNewer("", "1.1")).toBe(false);
	expect(isNewer("1.1", "")).toBe(true);
	expect(
		isNewer("2026-10-29T10:00:00.000+0300", "2026-10-28T23:00:00.000+0300"),
	).toBe(true);
	expect(isNewer("approved", "")).toBe(true);
	expect(isNewer("", "approved")).toBe(false);
});

test("only a turn you typed reads the ping, not a scheduled check", () => {
	const ping = { role: "assistant" as const };
	expect(startedByYou([{ role: "user" }, ping])).toBe(false);
	expect(startedByYou([ping, { role: "user" }])).toBe(true);
	expect(startedByYou([])).toBe(false);
});

test("Stop watching drops a running Ping me when..., keeps the rest", () => {
	const s = () => useReplyWatch.getState();
	s().toggle(["jira:S-1"], "Stop", "pane-s");
	s().watchFor("the mail arrives", "Stop", "pane-s");
	s().watchFor("the deploy is done", "Other", "pane-o");
	expect(watchConditions(s().watches, "pane-s")).toEqual(["the mail arrives"]);
	s().stopWatchFor("pane-s");
	expect(watchingFor(s().watches, "pane-s")).toBe(false);
	expect(watchConditions(s().watches, "pane-s")).toEqual([]);
	// Ping me on the thread, and another session's watch, are left alone.
	expect(s().watches["jira:S-1"]?.paneId).toBe("pane-s");
	expect(watchingFor(s().watches, "pane-o")).toBe(true);
	s().stop("pane-s");
	s().stop("pane-o");
});

test("Stop watching clears a Happened ping that was never read", () => {
	const s = () => useReplyWatch.getState();
	s().watchFor("the edit is done", "Edit", "pane-f");
	const key = Object.keys(s().watches).find(
		(k) => s().watches[k]?.paneId === "pane-f",
	);
	s().fire(key ?? "", { event: "Happened", detail: "", at: 0 });
	expect(watchConditions(s().watches, "pane-f")).toEqual([]);
	expect(hasWatchFor(s().watches, "pane-f")).toBe(true);
	expect(unreadPing(s().watches, "pane-f")).toContain("Happened");
	s().stopWatchFor("pane-f");
	expect(s().watches[key ?? ""]).toBeUndefined();
	expect(hasWatchFor(s().watches, "pane-f")).toBe(false);
	expect(unreadPing(s().watches, "pane-f")).toBeNull();
});

test("the stop prompt names the watch and asks Claude to cancel its checks", () => {
	const prompt = stopWatchPrompt(["the mail arrives"]);
	expect(prompt).toContain("- the mail arrives");
	expect(prompt).toContain("CronDelete");
	expect(prompt).toContain("Don't reply ODIN PING");
});

test("a closed session's pings go with it, and come back when it is resumed", () => {
	useReplyWatch.setState({ watches: {} });
	const s = () => useReplyWatch.getState();
	s().toggle(["slack:C0123:1.1"], "Thread", "pane-old");
	s().watchFor("the deploy is done", "Deploy", "pane-old");
	s().toggle(["slack:C0123:2.2"], "Other", "pane-other");
	s().setStamps({ "slack:C0123:1.1": "5" }, { "slack:C0123:1.1": "news" });
	const titles = () => unreadPings(s().watches, "default").map((w) => w.title);
	expect(titles()).toEqual(["Thread"]);

	const released = s().release("pane-old");
	expect(titles()).toEqual([]);
	expect(Object.keys(s().watches)).toEqual(["slack:C0123:2.2"]);

	s().restore(released, "pane-new");
	expect(s().watches["slack:C0123:1.1"]).toMatchObject({
		paneId: "pane-new",
		stamp: "5",
	});
	expect(watchConditions(s().watches, "pane-new")).toEqual([
		"the deploy is done",
	]);
	s().stop("pane-new");
	s().stop("pane-other");
});

test("watches left by sessions closed before are dropped, open ones stay", () => {
	useReplyWatch.setState({ watches: {} });
	const s = () => useReplyWatch.getState();
	s().toggle(["jira:G-1"], "Gone", "pane-gone");
	s().toggle(["jira:H-1"], "Here", "pane-here");
	s().dropClosed({ "pane-here": {} });
	expect(Object.keys(s().watches)).toEqual(["jira:H-1"]);
	s().stop("pane-here");
});
