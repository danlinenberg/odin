import { afterEach, expect, test } from "bun:test";
import { moveBlocker, phoneMove, setPhoneMove } from "./phone-resume";

afterEach(() => setPhoneMove(null));

test("the phone's Move moves only a started session on the remote host", () => {
	expect(moveBlocker(undefined)).toBe("That session isn't on the board.");
	expect(moveBlocker({})).toBe("This session is already on your Mac.");
	expect(moveBlocker({ odinRemote: "dev-host", odinQueued: {} })).toBe(
		"This session hasn't started yet.",
	);
	expect(moveBlocker({ odinRemote: "dev-host" })).toBeNull();
});

test("with no board mounted the phone's Move says to open it", async () => {
	expect(await phoneMove("p1")).toBe("Open the board on your Mac.");
});

test("the phone's Move answers what the board's move answered", async () => {
	const asked: string[] = [];
	setPhoneMove(async (paneId) => {
		asked.push(paneId);
		return paneId === "p1" ? null : "The host did not answer.";
	});
	expect(await phoneMove("p1")).toBeNull();
	expect(await phoneMove("p2")).toBe("The host did not answer.");
	expect(asked).toEqual(["p1", "p2"]);
});
