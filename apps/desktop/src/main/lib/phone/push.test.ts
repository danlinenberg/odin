import { afterAll, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { openText } from "@odin/channel";
import { startRelay } from "@odin/relay";
import {
	createPusher,
	type Ended,
	pushRelay,
	pushText,
	sendPush,
} from "./push-send";

// Odin's relay with a test APNs key, and Apple played by the test.
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pushed: string[] = [];
const relay = startRelay({
	port: 0,
	hostname: "127.0.0.1",
	push: {
		keyId: "ABC123DEFG",
		teamId: "TEAM123456",
		topic: "com.example.odin",
		key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
	},
	pushTransport: async (host, path, _headers, body) => {
		pushed.push(`${host}${path} ${body}`);
		return { status: 200 };
	},
});
pushRelay.url = `http://127.0.0.1:${relay.port}/push`;
afterAll(() => void relay.stop(true));

test("Odin sends the end times to its relay, which pushes them with the app's key", async () => {
	const token = "ab".repeat(32);
	expect(
		await sendPush({ token, topic: "com.example.odin", sandbox: false }, [5]),
	).toEqual({ sent: "production" });
	expect(pushed).toEqual([
		`https://api.push.apple.com/3/device/${token} {"aps":{"content-available":1},"ended":[5]}`,
	]);
});

test("a banner names the sessions that just ended, readable by the phone alone", async () => {
	pushed.length = 0;
	const seal = Buffer.alloc(32, 7).toString("base64");
	const phones = [
		{ key: "new", push: { token: "cd".repeat(32), topic: "a", seal } },
		{ key: "old", push: { token: "ef".repeat(32), topic: "a" } },
	];
	let turns: Ended[] = [{ at: 1, forPhone: true, title: "Before" }];
	const pusher = createPusher({
		phones: () => phones,
		ended: async () => turns,
		answered: () => {},
	});
	pusher.told(1);
	turns = [
		{ at: 3, forPhone: true, title: "Fix the login" },
		{ at: 2, forPhone: false },
		...turns,
	];
	await pusher.check();
	const [named, counted] = pushed.map((p) =>
		JSON.parse(p.slice(p.indexOf("{"))),
	);
	// The relay and Apple see the count, for both phones.
	expect(pushed.join()).not.toContain("Fix the login");
	expect(named.aps.alert.body).toBe("2 sessions are waiting on you");
	expect(named.aps["mutable-content"]).toBe(1);
	expect(
		JSON.parse(openText(new Uint8Array(32).fill(7), named.sealed)),
	).toEqual({ title: "Fix the login", body: "Waiting on you" });
	// An app from before the key.
	expect(counted.aps.alert.body).toBe("2 sessions are waiting on you");
	expect(counted.aps["mutable-content"]).toBeUndefined();
	expect(counted.sealed).toBeUndefined();
});

test("several at once are listed under the count, and the longest still fit in a push", async () => {
	expect(pushText(["Fix the\nlogin", ""])).toEqual({
		title: "2 sessions are waiting on you",
		body: "Fix the login\nA session",
	});
	expect(pushText(["a", "b", "c", "d", "e", "f"]).body).toBe(
		"a\nb\nc\nd\nand 2 more",
	);
	pushed.length = 0;
	const sent = await sendPush(
		{
			token: "12".repeat(32),
			topic: "a",
			sandbox: false,
			seal: Buffer.alloc(32, 7).toString("base64"),
		},
		Array(50).fill(1_767_261_600_000),
		50,
		Array(50).fill("🎉".repeat(300)),
	);
	expect(sent).toEqual({ sent: "production" });
	const body = pushed[0]?.slice(pushed[0].indexOf("{")) ?? "";
	expect(Buffer.byteLength(body)).toBeLessThan(4_096);
});
