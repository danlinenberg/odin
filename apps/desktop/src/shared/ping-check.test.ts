import { expect, test } from "bun:test";
import { quietCheckReader } from "./ping-check";

const check = {
	type: "user",
	isMeta: true,
	turnOrigin: "scheduled",
	message: {
		content: "Did Alex reply? If so, reply ODIN PING 7: NEW - <what you saw>",
	},
};
const typed = {
	type: "user",
	turnOrigin: "human",
	message: { content: "hi" },
};
const said = (text: string) => ({
	type: "assistant",
	message: { content: [{ type: "text", text }] },
});
const ran = {
	type: "assistant",
	message: { content: [{ type: "tool_use", id: "t1", name: "Bash" }] },
};
const result = {
	type: "user",
	message: { content: [{ type: "tool_result", tool_use_id: "t1" }] },
};
const shown = (lines: object[]) => {
	const quiet = quietCheckReader();
	return lines.filter((line) => !quiet(line));
};

test("a check that found nothing is quiet, steps and all", () => {
	const nothing = said("No reply from Alex yet; still watching.");
	const none = said("Nothing new.\n\n**ACTION ITEMS:** none");
	expect(
		shown([typed, said("ok"), check, ran, result, nothing, check, none]),
	).toEqual([typed, said("ok")]);
});

test("a check that pings, needs you or fails shows from that line on", () => {
	const ping = said("ODIN PING 7: NEW - Alex sent the quote");
	const items = said("Can't read it.\n\nACTION ITEMS\n\n1. Sign in to Slack");
	const failed = { ...said("Please run /login"), isApiErrorMessage: true };
	const ask = {
		type: "assistant",
		message: { content: [{ type: "tool_use", name: "AskUserQuestion" }] },
	};
	for (const loud of [ping, items, failed, ask])
		expect(shown([check, ran, result, loud, said("more")])).toEqual([
			loud,
			said("more"),
		]);
});

test("the turn after a check shows, whatever started it", () => {
	const queued = { type: "attachment", attachment: { type: "queued_command" } };
	const notice = { ...typed, turnOrigin: "task_notification" };
	const old = { type: "user", message: { content: "hi" } };
	for (const next of [typed, queued, notice, old])
		expect(shown([check, ran, next, said("answer")])).toEqual([
			next,
			said("answer"),
		]);
});

test("a compaction in the middle of a check shows, the check does not", () => {
	const boundary = { type: "system", subtype: "compact_boundary" };
	const summary = { ...typed, turnOrigin: undefined, isCompactSummary: true };
	expect(
		shown([check, ran, boundary, summary, said("Still watching.")]),
	).toEqual([boundary, summary]);
});

test("a scheduled turn that is no ping check shows", () => {
	const loop = { ...check, message: { content: "Check CI and fix it" } };
	expect(shown([check, loop, ran, said("Fixed it")])).toEqual([
		loop,
		ran,
		said("Fixed it"),
	]);
});
