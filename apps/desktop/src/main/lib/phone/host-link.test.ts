import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	hostKeysFor,
	hostLinkFile,
	hostLinkFor,
	hostLinksFor,
	saveHostLink,
} from "./host-link";

hostLinkFile.path = join(
	mkdtempSync(join(tmpdir(), "odin-host-link-")),
	"link.json",
);

test("each profile keeps its own link on a shared host", () => {
	saveHostLink("i-1", "odin://pair?k=work", "work");
	saveHostLink("i-1", "odin://pair?k=personal", "personal");
	expect(hostLinkFor("i-1", "work")).toBe("odin://pair?k=work");
	expect(hostLinkFor("i-1", "personal")).toBe("odin://pair?k=personal");
	// A profile never synced, another host, no host: none.
	expect(hostLinkFor("i-1", "side")).toBeNull();
	expect(hostLinkFor("i-2", "work")).toBeNull();
	expect(hostLinkFor(undefined, "work")).toBeNull();
});

test("a file from before links were kept per profile stands for its host", () => {
	writeFileSync(
		hostLinkFile.path,
		JSON.stringify({ instanceId: "i-1", link: "odin://pair?k=old" }),
	);
	expect(hostLinkFor("i-1", "work")).toBe("odin://pair?k=old");
	expect(hostLinkFor("i-2", "work")).toBeNull();
});

test("each host in a cluster keeps its own link, whichever synced last", () => {
	saveHostLink("i-main", "odin://pair?k=main", "work");
	saveHostLink("i-2", "odin://pair?k=two", "work");
	saveHostLink("i-3", "odin://pair?k=three", "work");
	expect(hostLinkFor("i-main", "work")).toBe("odin://pair?k=main");
	expect(hostLinksFor(["i-2", "i-gone", "i-3"], "work")).toEqual([
		"odin://pair?k=two",
		"odin://pair?k=three",
	]);
	expect(hostLinksFor(["i-2"], "personal")).toEqual([]);
});

test("a profile's host keys, one per host, for teammates to reach while this computer is closed", () => {
	saveHostLink("i-a", "odin://pair?k=keyB&r=wss%3A%2F%2Fr&h=A", "keys");
	saveHostLink("i-b", "odin://pair?k=keyA&r=wss%3A%2F%2Fr&h=B", "keys");
	saveHostLink("i-c", "odin://pair?k=keyA&r=wss%3A%2F%2Fr&h=C", "keys");
	expect(hostKeysFor("keys")).toEqual(["keyA", "keyB"]);
	expect(hostKeysFor("nobody")).toEqual([]);
});
