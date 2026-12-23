import { describe, expect, it } from "bun:test";
import { activeSessions } from "./active-sessions";
import type { Pane } from "./tabs-types";

const pane = (p: Partial<Pane> & { id: string }): Pane =>
	({
		type: "terminal",
		odinTaskTitle: p.id,
		...p,
	}) as Pane;

describe("activeSessions", () => {
	it("lists this profile's live sessions, needs-you first, with their source", () => {
		const panes = Object.fromEntries(
			[
				pane({
					id: "working",
					status: "working",
					odinSource: "jira",
					odinContact: "Ladis",
					odinTags: ["infra", "off-hours"],
					initialCwd: "/Users/dan/dev/odin/",
				}),
				pane({ id: "asking", status: "permission", odinSource: "reactions" }),
				// Dead: the daemon doesn't list it, so it isn't active.
				pane({ id: "dead", status: "working", odinSource: "pr" }),
				// Another profile's work.
				pane({ id: "other", status: "working", odinProfile: "work" }),
				// A terminal opened by hand, not a session.
				pane({ id: "plain", status: "working", odinTaskTitle: undefined }),
			].map((p) => [p.id, p]),
		);
		expect(
			activeSessions(
				panes,
				new Set(["working", "asking", "other", "plain"]),
				"default",
			),
		).toEqual([
			{
				paneId: "asking",
				title: "asking",
				source: "reactions",
				column: "permission",
				contact: null,
				tags: [],
				remote: null,
				connected: true,
				repo: null,
				starred: false,
				statusAt: null,
				night: false,
			},
			{
				paneId: "working",
				title: "working",
				source: "jira",
				column: "working",
				contact: "Ladis",
				tags: ["infra"],
				remote: null,
				connected: true,
				repo: "odin",
				starred: false,
				statusAt: null,
				// The board drops "off-hours" from tags; the flag carries it.
				night: true,
			},
		]);
	});

	it("with ended sessions, lists them in Idle - not the ones put away as Done", () => {
		const panes = Object.fromEntries(
			[
				pane({ id: "live", status: "working" }),
				pane({ id: "ended", status: "working" }),
				pane({ id: "done", status: "review", completed: true }),
			].map((p) => [p.id, p]),
		);
		const columns = (withEnded: boolean) =>
			activeSessions(panes, new Set(["live"]), null, withEnded).map(
				(s) => `${s.paneId}:${s.column}`,
			);
		expect(columns(false)).toEqual(["live:working"]);
		expect(columns(true)).toEqual(["live:working", "ended:idle"]);
	});
	it("shows the tags you added by hand, and the Auto-started pill's emoji", () => {
		const panes = {
			mine: pane({
				id: "mine",
				odinTags: ["auto-started", "billing", "ui"],
			}),
		};
		const [session] = activeSessions(
			panes,
			new Set(["mine"]),
			"default",
			false,
			{
				customTags: ["billing"],
				launchEmoji: "\u{1F680}",
			},
		);
		// "ui" is from the old vocabulary and was never added by hand: still hidden.
		expect(session.tags).toEqual(["auto-started", "billing"]);
		expect(session.launchEmoji).toBe("\u{1F680}");
	});
	it("names a child's parent, by paneId and title, from the group's leader", () => {
		const panes = Object.fromEntries(
			[
				pane({
					id: "lead",
					odinTaskTitle: "Plan",
					odinGroup: { name: "ship", color: "blue", leader: true },
				}),
				pane({
					id: "kid",
					odinTaskTitle: "Backend",
					odinGroup: { name: "ship", color: "blue" },
				}),
				pane({
					id: "solo",
					odinTaskTitle: "Solo",
				}),
			].map((p) => [p.id, p]),
		);
		const sessions = activeSessions(
			panes,
			new Set(["lead", "kid", "solo"]),
			"default",
		);
		const by = (id: string) => sessions.find((s) => s.paneId === id);
		expect(by("lead")?.group).toEqual({
			name: "ship",
			color: "blue",
			leader: true,
		});
		expect(by("lead")?.parent).toBeUndefined();
		expect(by("kid")?.group).toEqual({ name: "ship", color: "blue" });
		expect(by("kid")?.parent).toEqual({ paneId: "lead", title: "Plan" });
		expect(by("solo")?.group).toBeUndefined();
		expect(by("solo")?.parent).toBeUndefined();
	});
});
