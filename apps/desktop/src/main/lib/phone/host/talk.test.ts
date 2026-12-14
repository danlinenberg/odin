import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	acceptChannel,
	connectChannel,
	connectSocket,
	generateKeyPair,
	websocketPipe,
} from "@odin/channel";
import { startRelay } from "@odin/relay";
import { peerAddress } from "../../agent-talk/overlap-logic";
import { dialRelay } from "../channel-host";
import { createTrust } from "../trust";
import { shell } from "./router";
import { hostPaths } from "./sessions";
import { startTalkServer, talkFromSession } from "./talk";

const home = mkdtempSync(join(tmpdir(), "odin-host-talk-"));
hostPaths.home = home;
mkdirSync(hostPaths.dir, { recursive: true });

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const relay = startRelay({ port: 0, hostname: "127.0.0.1" });
const url = `ws://127.0.0.1:${relay.port}`;

// Alex is a teammate: their computer is up, and answers /talk.
const alex = generateKeyPair();
const fromHost: Record<string, unknown>[] = [];
const stopAlex = dialRelay(url, peerAddress(alex.publicKey), (pipe) =>
	acceptChannel(pipe, {
		me: alex,
		accept: () => true,
		handle: async (request) => {
			fromHost.push(JSON.parse(Buffer.from(request.body).toString("utf8")));
			return {
				status: 200,
				headers: { "content-type": "application/json" },
				body: new Uint8Array(Buffer.from("{}")),
			};
		},
	}),
);
const stranger = generateKeyPair();

const trust = createTrust({
	identity: join(hostPaths.dir, "identity"),
	devices: join(hostPaths.dir, "devices.json"),
});
writeFileSync(
	join(hostPaths.dir, "agent-team.json"),
	JSON.stringify({
		name: "me",
		relay: url,
		peers: { [b64(alex.publicKey)]: { name: "alex", relay: url } },
	}),
);
const stopTalk = startTalkServer(url, trust);

afterAll(() => {
	stopTalk();
	stopAlex();
	relay.stop(true);
});

/** One turn to the host, as a teammate's Odin sends it. */
async function sendAs(
	who: ReturnType<typeof generateKeyPair>,
	body: object,
): Promise<number> {
	const host = trust.identity().publicKey;
	const socket = await connectSocket(`${url}/connect/${peerAddress(host)}`);
	const channel = await connectChannel(websocketPipe(socket), {
		me: who,
		host,
		hello: { v: 1 },
	});
	try {
		const res = await channel.request({
			method: "POST",
			path: "/talk",
			headers: { "content-type": "application/json" },
			body: new Uint8Array(Buffer.from(JSON.stringify(body))),
		});
		return res.status;
	} finally {
		channel.close();
	}
}

const log = () =>
	JSON.parse(readFileSync(join(hostPaths.dir, "agent-talk.json"), "utf8"));

const ID = "a".repeat(24);

test("a teammate's turn reaches the host with the computer closed; nobody else's does", async () => {
	expect(await sendAs(stranger, { conversation: ID, text: "hi" })).toBe(403);
	expect(
		await sendAs(alex, { conversation: ID, text: "which env did it run on?" }),
	).toBe(200);
	// No session has it and Tasks with the Mac closed is off: it waits for the computer.
	expect(log()[ID].messages).toEqual([
		expect.objectContaining({
			mine: false,
			text: "which env did it run on?",
			unseen: true,
		}),
	]);
});

test("the turn goes into the host session that already has the conversation", async () => {
	const typed: string[] = [];
	shell.run = async (script) => {
		typed.push(script);
		return 0;
	};
	const SESSION = "11111111-2222-3333-4444-555555555555";
	const { tmux, procs } = await import("./sessions");
	tmux.run = async (args) =>
		args[0] === "list-sessions" ? `odin-${SESSION}\t101\t1000\n` : "";
	procs.claudeParents = async () => new Set(["101"]);
	const all = log();
	all[ID].hostSession = SESSION;
	writeFileSync(join(hostPaths.dir, "agent-talk.json"), JSON.stringify(all));
	expect(
		await sendAs(alex, { conversation: ID, text: "and the region?" }),
	).toBe(200);
	for (
		let i = 0;
		i < 50 && log()[ID].messages.some((t: { unseen?: boolean }) => t.unseen);
		i++
	)
		await Bun.sleep(20);
	expect(log()[ID].messages.every((t: { unseen?: boolean }) => !t.unseen)).toBe(
		true,
	);
	const pasted = typed.map((script) =>
		[...script.matchAll(/'([A-Za-z0-9+/=]{20,})'/g)]
			.map((m) => Buffer.from(m[1] ?? "", "base64").toString())
			.join(""),
	);
	expect(pasted.join("\n")).toContain('phone-host.js" talk');
});

test("the host session's reply goes out with the host's key; a secret never does", async () => {
	expect(await talkFromSession(ID, "staging, eu-west-1")).toContain(
		"Sent to Alex's agent",
	);
	expect(fromHost.at(-1)).toEqual({
		conversation: ID,
		text: "staging, eu-west-1",
	});
	expect(await talkFromSession(ID, "token: abcdefghijk")).toContain("Not sent");
	expect(await talkFromSession("b".repeat(24), "hi")).toBe(
		"No such conversation.",
	);
});
