import { beforeEach, expect, test } from "bun:test";
import {
	KEEP_PER_SESSION,
	type StashedMessage,
	textsOnly,
	useChatStash,
} from "./chat-stash";

const file = (name: string): StashedMessage["files"][number] => ({
	preview: { url: name, name, file: true },
	path: Promise.resolve(`/tmp/${name}`),
});
const stash = (id: string, text = id, files: StashedMessage["files"] = []) => ({
	id,
	text,
	files,
});
const ids = (paneId: string) =>
	useChatStash.getState().byPane[paneId]?.map((s) => s.id) ?? [];

beforeEach(() => useChatStash.setState({ byPane: {} }));

test("a session holds several stashes, the newest last, apart from other sessions", () => {
	const { add, remove } = useChatStash.getState();
	add("one", stash("a"));
	add("one", stash("b"));
	add("one", stash("c"));
	add("two", stash("d"));
	expect(ids("one")).toEqual(["a", "b", "c"]);
	remove("one", "b");
	expect(ids("one")).toEqual(["a", "c"]);
	expect(ids("two")).toEqual(["d"]);
});

test("a file that could not be saved leaves its stash, and an empty stash goes", () => {
	const { add, dropFiles } = useChatStash.getState();
	const lost = file("lost.pdf");
	const kept = file("kept.pdf");
	add("one", stash("a", "with words", [lost, kept]));
	add("one", stash("b", "", [lost]));
	dropFiles("one", [lost]);
	expect(useChatStash.getState().byPane.one).toEqual([
		stash("a", "with words", [kept]),
	]);
});

test("a restart keeps the texts and not the attachments", () => {
	expect(
		textsOnly({
			one: [stash("a", "words", [file("x.pdf")]), stash("b", "", [file("y")])],
			two: [stash("c", "", [file("z")])],
		}),
	).toEqual({ one: [stash("a", "words")] });
});

test("storage is bounded: the newest stashes of the last sessions", () => {
	const many = Array.from({ length: 60 }, (_, i) => stash(`${i}`));
	const stored = textsOnly(
		Object.fromEntries(many.map(({ id }) => [`pane-${id}`, many])),
	);
	expect(Object.keys(stored)).toHaveLength(50);
	expect(stored["pane-59"]).toEqual(many.slice(-KEEP_PER_SESSION));
	expect(stored["pane-0"]).toBeUndefined();
});
