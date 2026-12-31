import { describe, expect, it } from "bun:test";
import {
	answeredConnectNote,
	answeredLeaderNote,
	CONNECT_NOTE_START,
	groupName,
	groupNotifyMode,
	keepGroupsTogether,
	leaderNote,
	leaderNoteTargets,
	listGroups,
	memberNote,
	memberNoteTarget,
	nextGroupColor,
	noteDelivery,
	readSessionMessage,
	type SessionGroup,
	sessionMessage,
	turnEnded,
	withGroup,
	withGroupColor,
	withGroupNotify,
	withLeader,
	withOfferedUpdate,
	withoutLoneParents,
	withPlaceOf,
	withStartedBy,
} from "./session-group";

type P = { id: string; odinGroup?: SessionGroup };
const panes = (...ids: string[]): Record<string, P> =>
	Object.fromEntries(ids.map((id) => [id, { id }]));

describe("session groups", () => {
	it("cleans a typed name", () => {
		expect(groupName("  release   work ")).toBe("release work");
		expect(groupName("   ")).toBe("");
		expect(groupName("x".repeat(50))).toHaveLength(32);
	});

	it("a new group takes the next free colour, a joiner takes the group's", () => {
		let state = withGroup(panes("a", "b", "c"), "a", "Release");
		expect(state.a.odinGroup).toEqual({ name: "Release", color: "blue" });
		state = withGroup(state, "b", "Docs");
		expect(state.b.odinGroup?.color).toBe("green");
		state = withGroup(state, "c", " Release ");
		expect(state.c.odinGroup?.color).toBe("blue");
		expect(listGroups(state)).toEqual([
			{ name: "Docs", color: "green", count: 1, notify: "off" },
			{ name: "Release", color: "blue", count: 2, notify: "off" },
		]);
	});

	it("an empty name takes the session out, and removes the key", () => {
		const state = withGroup(withGroup(panes("a"), "a", "Release"), "a", "");
		expect("odinGroup" in state.a).toBe(false);
		expect(listGroups(state)).toEqual([]);
	});

	it("rejoining the same group changes nothing", () => {
		const state = withGroup(panes("a"), "a", "Release");
		expect(withGroup(state, "a", "Release")).toBe(state);
	});

	it("colours run out without crashing", () => {
		const used = [
			"blue",
			"green",
			"amber",
			"red",
			"purple",
			"pink",
			"cyan",
			"grey",
		] as const;
		expect(nextGroupColor(used.map((color) => ({ color })))).toBe("blue");
	});

	it("one leader per group; moving groups drops the lead", () => {
		let state = withGroup(panes("a", "b"), "a", "Release");
		state = withGroup(state, "b", "Release");
		state = withLeader(state, "a", true);
		state = withLeader(state, "b", true);
		expect(state.a.odinGroup?.leader).toBeUndefined();
		expect(state.b.odinGroup?.leader).toBe(true);
		expect(listGroups(state)[0].leaderPaneId).toBe("b");
		state = withGroup(state, "b", "Docs");
		expect(state.b.odinGroup?.leader).toBeUndefined();
		expect(withLeader(panes("x"), "x", true)).toEqual(panes("x"));
	});

	it("colour and the note switch apply to every member and new joiners", () => {
		let state = withGroup(panes("a", "b", "c"), "a", "Release");
		state = withGroup(state, "b", "Release");
		state = withGroupColor(state, "Release", "pink");
		state = withGroupNotify(state, "Release", "always");
		expect(state.a.odinGroup).toEqual({
			name: "Release",
			color: "pink",
			notify: true,
		});
		state = withGroup(state, "c", "Release");
		expect(state.c.odinGroup?.notify).toBe(true);
		state = withGroupNotify(state, "Release", "ask");
		expect(state.c.odinGroup?.notify).toBe("ask");
		expect(listGroups(state)[0].notify).toBe("ask");
		state = withGroupNotify(state, "Release", "off");
		expect("notify" in (state.b.odinGroup ?? {})).toBe(false);
	});

	it("the note choice reads the old tick as Always", () => {
		expect(groupNotifyMode(undefined)).toBe("off");
		expect(groupNotifyMode(false)).toBe("off");
		expect(groupNotifyMode(true)).toBe("always");
		expect(groupNotifyMode("ask")).toBe("ask");
	});

	it("a working member's note waits for its turn to end", () => {
		expect(noteDelivery("working", true)).toBe("queue");
		expect(noteDelivery("working", false)).toBe("queue");
		expect(noteDelivery("review", true)).toBe("type");
		expect(noteDelivery("review", false)).toBe("skip");
		expect(noteDelivery("permission", true)).toBe("skip");
		expect(noteDelivery(undefined, true)).toBe("skip");
	});

	it("a newer turn's offered update replaces the one still open", () => {
		let offers = withOfferedUpdate({}, "a", ["b", "c"]);
		offers = withOfferedUpdate(offers, "x", ["y"]);
		offers = withOfferedUpdate(offers, "a", ["c"]);
		expect(offers).toEqual({ x: ["y"], a: ["c"] });
		expect(withOfferedUpdate(offers, "a", [])).toEqual({ x: ["y"] });
	});

	it("only a leader with the note on reaches the other members", () => {
		let state = withGroup(panes("a", "b", "c", "d"), "a", "Release");
		state = withGroup(state, "b", "Release");
		state = withGroup(state, "c", "Release");
		state = withGroup(state, "d", "Docs");
		state = withLeader(state, "a", true);
		expect(leaderNoteTargets(state, "a")).toEqual([]);
		state = withGroupNotify(state, "Release", "ask");
		expect(leaderNoteTargets(state, "a")).toEqual(["b", "c"]);
		state = withGroupNotify(state, "Release", "always");
		expect(leaderNoteTargets(state, "a")).toEqual(["b", "c"]);
		expect(leaderNoteTargets(state, "b")).toEqual([]);
		expect(leaderNoteTargets(state, "d")).toEqual([]);
	});

	it("a turn ends when working gives way to Done or Idle", () => {
		expect(turnEnded("working", "review")).toBe(true);
		expect(turnEnded("working", "idle")).toBe(true);
		expect(turnEnded("working", "permission")).toBe(false);
		expect(turnEnded("review", "idle")).toBe(false);
		expect(turnEnded(undefined, "review")).toBe(false);
	});

	it("the note names the group and leader, and the transcript when known", () => {
		const note = leaderNote({
			group: "Release",
			leaderTitle: "Ship the build",
			sessionId: "abc-123",
		});
		expect(note).toContain('"Release"');
		expect(note).toContain('"Ship the build"');
		expect(note).toContain("abc-123.jsonl");
		expect(leaderNote({ group: "R", leaderTitle: "T" })).not.toContain(
			"transcript",
		);
	});

	it("a member's finished turn goes to the leader, never a turn that only answered the leader", () => {
		let state = withGroup(panes("lead", "a", "b", "solo"), "lead", "Release");
		state = withGroup(state, "a", "Release");
		state = withGroup(state, "b", "Release");
		expect(memberNoteTarget(state, "a")).toBeUndefined();
		state = withLeader(state, "lead", true);
		expect(memberNoteTarget(state, "a")).toBe("lead");
		expect(memberNoteTarget(state, "lead")).toBeUndefined();
		expect(memberNoteTarget(state, "solo")).toBeUndefined();

		const fromLeader = leaderNote({ group: "Release", leaderTitle: "Plan" });
		expect(
			answeredLeaderNote([
				{ role: "user", text: "Fix the build" },
				{ role: "user", text: fromLeader },
				{ role: "assistant", text: "Noted, nothing changes here." },
			]),
		).toBe(true);
		expect(
			answeredLeaderNote([
				{ role: "user", text: fromLeader },
				{ role: "user", text: "Now fix the build" },
				{ role: "assistant", text: "Fixed." },
			]),
		).toBe(false);

		const note = memberNote({
			group: "Release",
			memberTitle: "Fix the build",
			reply: "Long story.\n\n**TL;DR:** the build is green again.\n\nMore.",
			sessionId: "abc",
		});
		expect(note).toContain('"Fix the build"');
		expect(note).toContain('"the build is green again."');
		expect(note).toContain("abc.jsonl");
		expect(answeredLeaderNote([{ role: "user", text: note }])).toBe(false);
		expect(
			memberNote({ group: "R", memberTitle: "T", reply: "x".repeat(900) }),
		).toContain(`${"x".repeat(400)}…`);
	});
});

describe("sessionMessage", () => {
	it("says who sent it and how to answer, and the chat reads back only the message", () => {
		const text = 'Which env?\n\nI see "staging" in the log.';
		const note = sessionMessage({ paneId: "p1", title: 'Fix "x"', text });
		expect(note).toContain("--data-urlencode to=p1 ");
		expect(note).toContain("not the user's go-ahead");
		expect(readSessionMessage(note)).toEqual({ title: 'Fix "x"', said: text });
		expect(
			readSessionMessage(
				sessionMessage({
					paneId: "p1",
					title: "Kid",
					text,
					group: "Release",
					sessionId: "s1",
				}),
			),
		).toEqual({ title: "Kid", said: text });
		expect(
			readSessionMessage(leaderNote({ group: "g", leaderTitle: "T" })),
		).toBeNull();
	});
});

describe("answeredConnectNote", () => {
	const note = {
		role: "user",
		text: `${CONNECT_NOTE_START}you and Alex both said yes.`,
	};
	const work = { role: "user", text: "Fix the build" };
	const reply = { role: "assistant", text: "Done." };

	it("is true for a turn only about connecting", () => {
		expect(answeredConnectNote([work, reply, note, reply])).toBe(true);
		expect(
			answeredConnectNote([note, reply, { ...note, queued: true }, reply]),
		).toBe(true);
	});

	it("is false when the turn also did work", () => {
		expect(
			answeredConnectNote([work, reply, { ...note, queued: true }, reply]),
		).toBe(false);
		expect(
			answeredConnectNote([note, reply, { ...work, queued: true }, reply]),
		).toBe(false);
		expect(answeredConnectNote([note, reply, work, reply])).toBe(false);
		expect(answeredConnectNote([])).toBe(false);
	});
});

describe("a session that starts sessions", () => {
	type T = P & { odinTaskTitle?: string };
	const board = (): Record<string, T> => ({
		lead: { id: "lead", odinTaskTitle: "Work every open ticket" },
		a: { id: "a" },
		b: { id: "b" },
	});

	it("leads a new group named after it, with each session it starts", () => {
		let next = withStartedBy(board(), "lead", "a");
		next = withStartedBy(next, "lead", "b");
		expect(next.lead.odinGroup).toMatchObject({
			name: "Work every open ticket",
			leader: true,
		});
		expect(next.a.odinGroup?.name).toBe("Work every open ticket");
		expect(next.b.odinGroup?.name).toBe("Work every open ticket");
		expect(next.a.odinGroup?.leader).toBeUndefined();
		expect(listGroups(next)).toHaveLength(1);
	});

	it("adds to the group it is a member of, without taking the lead", () => {
		let start = withStartedBy(board(), "lead", "a");
		start = withStartedBy(start, "a", "b");
		expect(start.b.odinGroup?.name).toBe("Work every open ticket");
		expect(start.a.odinGroup?.leader).toBeUndefined();
		expect(start.lead.odinGroup?.leader).toBe(true);
	});

	it("never takes another group's name", () => {
		const taken = withGroup(board(), "b", "Work every open ticket");
		const next = withStartedBy(taken, "lead", "a");
		expect(next.lead.odinGroup?.name).toBe("Work every open ticket 2");
		expect(next.b.odinGroup?.leader).toBeUndefined();
	});
});

describe("withoutLoneParents", () => {
	type T = P & { odinTaskTitle?: string };
	const without = (board: Record<string, T>, ...ids: string[]) =>
		Object.fromEntries(
			Object.entries(board).filter(([id]) => !ids.includes(id)),
		);
	const started = (): Record<string, T> =>
		withStartedBy(
			withStartedBy(
				{
					lead: { id: "lead", odinTaskTitle: "Run" },
					a: { id: "a" },
					b: { id: "b" },
				},
				"lead",
				"a",
			),
			"lead",
			"b",
		);

	it("removes the group once its last child session closes", () => {
		const board = started();
		const oneLeft = withoutLoneParents(board, without(board, "a"));
		expect(oneLeft.lead.odinGroup?.leader).toBe(true);
		const none = withoutLoneParents(oneLeft, without(oneLeft, "b"));
		expect(none.lead).toEqual({ id: "lead", odinTaskTitle: "Run" });
		expect(listGroups(none)).toHaveLength(0);
	});

	it("keeps a group with no parent, and one still being made", () => {
		const byHand = withGroup(
			withGroup(panes("x", "y"), "x", "Mine"),
			"y",
			"Mine",
		);
		expect(
			withoutLoneParents(byHand, without(byHand, "y")).x.odinGroup?.name,
		).toBe("Mine");
		const led = withLeader(byHand, "x", true);
		// Taken out from the menu, not closed: the group stays.
		const out = withGroup(led, "y", undefined);
		expect(withoutLoneParents(led, out)).toBe(out);
	});

	it("follows the same rule for a hand-made group with a parent", () => {
		const led = withLeader(
			withGroup(withGroup(panes("x", "y"), "x", "Mine"), "y", "Mine"),
			"x",
			true,
		);
		expect(
			withoutLoneParents(led, without(led, "y")).x.odinGroup,
		).toBeUndefined();
	});
});

describe("keepGroupsTogether", () => {
	const rank = (status: string) =>
		["permission", "review", "working", "idle"].indexOf(status);
	const card = (
		id: string,
		status: string,
		group?: string,
		leader = false,
	) => ({
		pane: {
			id,
			...(group
				? { odinGroup: { name: group, color: "blue" as const, leader } }
				: {}),
		},
		status,
	});

	it("puts a group where its most urgent member is, leader first", () => {
		const out = keepGroupsTogether(
			[
				card("x", "working"),
				card("m1", "working", "G"),
				card("lead", "working", "G", true),
				card("y", "review"),
				card("m2", "permission", "G"),
			],
			rank,
		);
		expect(out.map((c) => [c.pane.id, c.place, c.status])).toEqual([
			["x", "working", "working"],
			["y", "review", "review"],
			["lead", "permission", "working"],
			["m1", "permission", "working"],
			["m2", "permission", "permission"],
		]);
	});

	it("keeps a group's idle members in idle, together", () => {
		const out = keepGroupsTogether(
			[
				card("m1", "idle", "G"),
				card("lead", "permission", "G", true),
				card("m2", "idle", "G"),
			],
			rank,
			"idle",
		);
		expect(out.map((c) => [c.pane.id, c.place])).toEqual([
			["m1", "idle"],
			["m2", "idle"],
			["lead", "permission"],
		]);
	});

	it("leaves a board with no groups as it was", () => {
		const cards = [card("a", "idle"), card("b", "working")];
		expect(keepGroupsTogether(cards, rank)).toEqual(
			cards.map((c) => ({ ...c, place: c.status })),
		);
	});

	it("a start-over takes the old card's group, parent role, star and priority", () => {
		const group: SessionGroup = {
			name: "review",
			color: "purple",
			leader: true,
		};
		const before = {
			old: {
				id: "old",
				odinGroup: group,
				odinStarred: true,
				odinPriority: "high",
			},
			kid: {
				id: "kid",
				odinGroup: { name: "review", color: "purple" as const },
			},
			fresh: { id: "fresh" },
		} as Record<string, P & { odinStarred?: boolean; odinPriority?: string }>;
		const after = withPlaceOf(before, "old", "fresh");
		expect(after.fresh).toEqual({
			id: "fresh",
			odinGroup: group,
			odinStarred: true,
			odinPriority: "high",
		});
		const { old: _, ...rest } = after;
		expect(memberNoteTarget(rest, "kid")).toBe("fresh");
		// Nothing to carry: the same object back.
		const plain = panes("a", "b");
		expect(withPlaceOf(plain, "a", "b")).toBe(plain);
	});
});
