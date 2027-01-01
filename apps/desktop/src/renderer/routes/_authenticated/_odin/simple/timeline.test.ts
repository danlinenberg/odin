import { expect, test } from "bun:test";
import type { BriefMessage } from "../board/brief";
import {
	conditionPrompt,
	resumeWatchPrompt,
	stopWatchPrompt,
} from "../components/ReplyWatch";
import { asksOf, gist, lastHeard, myWords, stepsOf } from "./timeline";

const say = (role: BriefMessage["role"], text: string): BriefMessage => ({
	role,
	text,
	at: null,
});
const read = (text: string) => text.trim() || null;

test("each round is your words and Odin's last message in it", () => {
	const steps = stepsOf(
		[
			say("user", "The task brief"),
			say("assistant", "Looking"),
			say("assistant", "Here are three names"),
			say("user", "Take the second"),
			say("assistant", "Done"),
		],
		read,
	);
	expect(steps.map(({ you, odin }) => [you, odin])).toEqual([
		[null, "Here are three names"],
		["Take the second", "Done"],
	]);
});

test("a note Odin typed is not your message", () => {
	const steps = stepsOf(
		[
			say("user", "Brief"),
			say("assistant", "Opened the PR"),
			say("user", "[Odin] CI passed"),
			say("assistant", "All green"),
		],
		read,
	);
	expect(steps).toHaveLength(1);
	expect(steps[0]?.odin).toBe("All green");
});

test("a message with no answer yet is a round of its own", () => {
	const steps = stepsOf(
		[say("user", "Brief"), say("assistant", "Ok"), say("user", "More")],
		read,
	);
	expect(steps.at(-1)).toMatchObject({ you: "More", odin: null });
});

test("an answer to an action item is only the answer", () => {
	expect(
		myWords(
			"Action item 1 (Pick a name [Dawn | Dusk]): Dawn\nAction item 2 (Send it (you only)): Sent",
		),
	).toBe("Dawn\nSent");
	expect(myWords("Looks good")).toBe("Looks good");
});

test("a reply in one line leaves its action items out", () => {
	const reply =
		"**Three names** are ready.\n\nMore about them.\n\nACTION ITEMS\n1. Pick one [A | B]";
	expect(gist(reply)).toBe("Three names are ready.");
	expect(asksOf(reply).asks).toEqual(["Pick one [A | B]"]);
	expect(asksOf("All done.\n\nACTION ITEMS: none").asks).toEqual([]);
});

test("a watch reads as what you asked and what happened", () => {
	const asked = "Ping me when: the deploy is done";
	expect(myWords(conditionPrompt("the deploy is done", "7"))).toBe(asked);
	expect(myWords(resumeWatchPrompt("the deploy is done", "7"))).toBe(asked);
	expect(myWords(stopWatchPrompt(["the deploy is done"]))).toBe(
		"Stop watching. I no longer want a ping for:\n- the deploy is done",
	);
	const steps = stepsOf(
		[
			say("user", "Brief"),
			say("assistant", "Checked.\n**ODIN PING 7: HAPPENED** - web is live"),
		],
		read,
	);
	expect(steps[0]?.odin).toBe("Checked.\nIt happened: web is live");
});

test("a message taken shows in a conversation at the read's 500-message cap", () => {
	const at = (n: number) => new Date(n * 1000).toISOString();
	const all = Array.from({ length: 502 }, (_, n) => ({
		...say(n % 2 ? "assistant" : "user", `${n}`),
		at: at(n),
	}));
	const before = all.slice(0, 500);
	const after = all.slice(1, 501);
	const count = (list: BriefMessage[]) =>
		list.filter((message) => message.role === "user").length;
	expect(count(after)).toBe(count(before));
	expect(lastHeard(before)).toBe(at(498));
	expect(lastHeard(after)).toBe(at(500));
	expect(lastHeard([])).toBeNull();
});

test("an image you sent is named by its file, not [Image #N]", () => {
	const steps = stepsOf(
		[
			say("user", "Brief"),
			say("assistant", "Ok"),
			{ ...say("user", "[Image #1] too wide"), imagePaths: ["/home/me/a.png"] },
		],
		read,
	);
	expect(steps.at(-1)?.you).toBe("too wide\n/home/me/a.png");
});
