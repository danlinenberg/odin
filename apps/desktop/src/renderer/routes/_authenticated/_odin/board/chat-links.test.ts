import { describe, expect, it } from "bun:test";
import {
	replyLink,
	replyTarget,
	withReplyLinks,
	withSchemes,
} from "./chat-links";

describe("withSchemes", () => {
	it("links a bare host with a path", () => {
		expect(withSchemes("Published (claude.ai/artifact/KuV95PZ) today.")).toBe(
			"Published (https://claude.ai/artifact/KuV95PZ) today.",
		);
	});

	it("leaves file paths, full URLs, links and code alone", () => {
		const text =
			"Edited src/utils/a.ts and docs/x.md; see https://github.com/o/r/pull/1, [pr](github.com/o/r) and `api.acme.com/v1`.";
		expect(withSchemes(text)).toBe(text);
	});
});

describe("reply links", () => {
	const session = "0f3c1a2b-1111-4222-8333-444455556666";
	const uuid = "5c392a59-c46c-44d3-b603-b3da19b19713";
	const link = replyLink(session, `${uuid}:1`);

	it("names the transcript and the reply's line, without the chat's block index", () => {
		expect(link).toBe(
			`~/.claude/projects/*/${session}.jsonl#${uuid} (one reply: the line in that file with this uuid)`,
		);
	});

	it("draws a pasted link as one the chat follows, hint and all", () => {
		const shown = withReplyLinks(`start case 3 from here ${link} please`);
		expect(shown).toBe(
			`start case 3 from here [link to a reply](#reply=${session}/${uuid}) please`,
		);
		expect(replyTarget(`#reply=${session}/${uuid}`)).toEqual({
			sessionId: session,
			replyId: uuid,
		});
	});

	it("links a path with the hint cut off, and leaves code and other text alone", () => {
		const bare = link.split(" ")[0];
		expect(withReplyLinks(bare)).toBe(
			`[link to a reply](#reply=${session}/${uuid})`,
		);
		expect(withReplyLinks(`\`${bare}\``)).toBe(`\`${bare}\``);
		expect(withReplyLinks("see ~/.claude/projects/x/a.jsonl")).toBe(
			"see ~/.claude/projects/x/a.jsonl",
		);
		expect(replyTarget("#session=abc")).toBeNull();
		expect(replyTarget(undefined)).toBeNull();
	});
});
