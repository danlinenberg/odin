import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOTIFICATION_EVENTS } from "shared/constants";

// Before the imports: ODIN_HOME_DIR is resolved at module load (as in listen.test.ts).
const home = mkdtempSync(join(tmpdir(), "overlap-autopilot-"));
process.env.ODIN_HOME_DIR = home;
const { ODIN_HOME_DIR } = await import("main/lib/app-environment");
// Never write the real ~/.odin/agent-overlap.json.
if (ODIN_HOME_DIR !== home)
	throw new Error(`ODIN_HOME_DIR is ${ODIN_HOME_DIR}`);
const { setGsdPanes } = await import("main/lib/gsd-guard");
const { notificationsEmitter, replyToOdinAction } = await import(
	"main/lib/notifications/server"
);
const { overlapAnswer } = await import("./overlap");
const file = join(home, "agent-overlap.json");

// Odin's window: answers each Allow / Don't allow ask with `answer`.
const asked: Record<string, string>[] = [];
let answer = "deny";
const window = (req: { id: string; args: Record<string, string> }) => {
	asked.push(req.args);
	replyToOdinAction(req.id, answer);
};
notificationsEmitter.on(NOTIFICATION_EVENTS.ODIN_ACTION, window);
setGsdPanes(["p1"]);
afterAll(() => {
	notificationsEmitter.off(NOTIFICATION_EVENTS.ODIN_ACTION, window);
	setGsdPanes([]);
});

const yes = { match: "m1", paneId: "p1", answer: "yes" };
const myYes = () => JSON.parse(readFileSync(file, "utf8")).matches.m1.myYes;

test("in Autopilot, a yes waits for the user's Allow in Odin's window", async () => {
	writeFileSync(
		file,
		JSON.stringify({
			sent: {},
			pairs: {},
			matches: { m1: { peer: "k1", paneId: "p1", at: Date.now() } },
		}),
	);
	expect(await overlapAnswer(yes)).toStartWith("Not answered");
	expect(asked).toHaveLength(1);
	expect(asked[0].what).toStartWith("Say yes to");
	expect(myYes()).toBe(undefined);

	answer = "allow";
	expect(await overlapAnswer(yes)).toStartWith("Saved.");
	expect(asked).toHaveLength(2);
	expect(myYes()).toBe(true);
});
