import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import {
	acceptChannel,
	type ChannelRequest,
	type ChannelResponse,
	connectChannel,
	connectSocket,
	websocketPipe,
} from "@odin/channel";
import { readOdinConfig } from "lib/trpc/routers/odin-config";
import { ODIN_HOME_DIR } from "main/lib/app-environment";
import { dialRelay } from "main/lib/phone/channel-host";
import { identity } from "main/lib/phone/trust";
import {
	cleanName,
	mergeHostTeam,
	nameFromSlack,
	type Peer,
	type Person,
	parseTeamLink,
	type Teammate,
	teamLink,
} from "./logic";
import { displayName, peerAddress } from "./overlap-logic";

/**
 * My team in Odin, and the encrypted line to each teammate's Odin: Noise IK
 * through the phone relay (packages/odin-relay only forwards ciphertext),
 * on an address apart from my phones'. Teammates are the other Odin users
 * on the remote hosts I use (no Accept: an administrator made their Linux
 * users), and anyone added by pasting their team link, who then gets a
 * request to accept mine. Only teammates get past /hello.
 */

/** Requests waiting for my OK: anyone with my link can send one, so they're capped. */
const MAX_REQUESTS = 20;

interface TeamState {
	peers: Record<string, Peer>;
	requests: Record<string, Peer>;
}

const statePath = () => join(ODIN_HOME_DIR, "agent-team.json");

let memory: TeamState | null = null;
export function team(): TeamState {
	if (memory) return memory;
	try {
		memory = JSON.parse(readFileSync(statePath(), "utf8")) as TeamState;
	} catch {
		memory = { peers: {}, requests: {} };
	}
	return memory;
}

export function saveTeam() {
	mkdirSync(ODIN_HOME_DIR, { recursive: true });
	writeFileSync(statePath(), JSON.stringify(team()), { mode: 0o600 });
}

export const talkOn = () => readOdinConfig().agentTalk?.on !== false;
/**
 * Whether Odin brings a session in by itself (contact notes, overlap
 * matching, a teammate's unasked conversation): only one on a remote host.
 * A session on this computer talks only when the user asks it to (askToTalk).
 */
export const talkSession = (pane: { odinRemote?: string } | undefined) =>
	!!pane?.odinRemote;
export const myName = () =>
	readOdinConfig().agentTalk?.name || userInfo().username;
export const b64 = (bytes: Uint8Array) =>
	Buffer.from(bytes).toString("base64url");

async function relay(): Promise<string> {
	const { relayForPeers } = await import("main/lib/phone/server");
	return relayForPeers();
}

export async function myLink(): Promise<string> {
	return teamLink({
		key: b64(identity().publicKey),
		relay: await relay(),
		name: myName(),
	});
}

/** Who a teammate is in my Slack, unless they changed their name in Odin since. */
const slackOf = (peer: Peer | undefined) =>
	peer?.slack?.of === peer?.name ? peer?.slack : undefined;

export const peerName = (key: string) => {
	const peer = team().peers[key];
	return peer ? (slackOf(peer)?.name ?? displayName(peer.name)) : "Someone";
};

export const peerPhoto = (key: string) => slackOf(team().peers[key])?.photo;

/** Everyone on my team, by the name they gave Odin and the one it shows. */
export const teamPeople = (): Person[] =>
	Object.entries(team().peers).map(([key, p]) => ({
		id: key,
		names: [p.name, peerName(key)],
	}));

/** Full names and photos from my Slack, when it is connected; asked every 10 minutes. */
let slackAskedAt = 0;
export async function syncSlackNames(): Promise<void> {
	if (Date.now() - slackAskedAt < 10 * 60_000) return;
	if (!Object.keys(team().peers).length) return;
	slackAskedAt = Date.now();
	const { slackPeople } = await import("lib/trpc/routers/slack");
	if (nameFromSlack(team().peers, await slackPeople())) saveTeam();
}

/** A teammate's link pasted in Settings: trust them, and ask them to trust me. */
export async function addTeammate(link: string): Promise<Teammate> {
	const mate = parseTeamLink(link);
	if (!mate) throw new Error("That isn't an Odin team link.");
	if (mate.key === b64(identity().publicKey))
		throw new Error("That's your own team link.");
	const state = team();
	state.peers[mate.key] = {
		...state.peers[mate.key],
		name: mate.name,
		relay: mate.relay,
		at: Date.now(),
		linked: true,
	};
	delete state.requests[mate.key];
	saveTeam();
	await sayHello(mate.key).catch(() => {});
	return mate;
}

export function acceptRequest(key: string, yes: boolean) {
	const state = team();
	const request = state.requests[key];
	if (!request) return;
	delete state.requests[key];
	if (yes)
		state.peers[key] = {
			...request,
			helloSent: true,
			at: Date.now(),
			linked: true,
		};
	saveTeam();
}

export function removeTeammate(key: string) {
	delete team().peers[key];
	saveTeam();
}

/** A host's list of its other Odin users' team links (POST /team on the host service). */
export function mergeHostMates(host: string, links: unknown) {
	const mates = (Array.isArray(links) ? links : [])
		.map((link) => (typeof link === "string" ? parseTeamLink(link) : null))
		.filter((mate): mate is Teammate => mate !== null);
	const state = team();
	mergeHostTeam(
		state.peers,
		host,
		mates,
		b64(identity().publicKey),
		Date.now(),
	);
	for (const key of Object.keys(state.peers)) delete state.requests[key];
	saveTeam();
}

/**
 * Someone not in my team called: they may have just turned Agent to agent
 * on, on a host I use. Asks my hosts again, at most every two minutes.
 */
let hostsAskedAt = 0;
async function askHostsAgain() {
	if (Date.now() - hostsAskedAt < 2 * 60_000) return;
	hostsAskedAt = Date.now();
	const { syncHostTeams } = await import("lib/trpc/routers/remote-host");
	await syncHostTeams().catch(() => {});
}

async function sayHello(key: string) {
	const peer = team().peers[key];
	if (!peer) return;
	await ask(key, "/hello", { name: myName(), relay: await relay() });
	peer.helloSent = true;
	saveTeam();
}

type Handler = (key: string, body: Record<string, unknown>) => Promise<unknown>;
const handlers = new Map<string, Handler>();
/** Paths a teammate's Odin may call; each answers with JSON. */
export const handle = (path: string, handler: Handler) =>
	handlers.set(path, handler);

const json = (status: number, body: unknown): ChannelResponse => ({
	status,
	headers: { "content-type": "application/json" },
	body: new Uint8Array(Buffer.from(JSON.stringify(body))),
});

async function answer(
	request: ChannelRequest,
	peer: Uint8Array,
): Promise<ChannelResponse> {
	if (!talkOn()) return json(403, {});
	const key = b64(peer);
	let body: Record<string, unknown>;
	try {
		body = JSON.parse(Buffer.from(request.body).toString("utf8") || "{}");
	} catch {
		return json(400, {});
	}
	const state = team();
	if (!state.peers[key]) await askHostsAgain();
	if (request.path === "/hello") {
		const name = cleanName(body.name);
		const relayUrl =
			typeof body.relay === "string" && /^wss?:\/\/\S+$/.test(body.relay)
				? body.relay
				: "";
		if (!name || !relayUrl) return json(400, {});
		const known = state.peers[key];
		if (known) Object.assign(known, { name, relay: relayUrl });
		else if (
			state.requests[key] ||
			Object.keys(state.requests).length < MAX_REQUESTS
		)
			state.requests[key] = { name, relay: relayUrl, at: Date.now() };
		saveTeam();
		return json(200, { known: !!known });
	}
	// The key is proven by the handshake; only teammates I accepted get further.
	if (!state.peers[key]) return json(403, {});
	const handler = handlers.get(request.path);
	if (!handler) return json(404, {});
	try {
		return json(200, (await handler(key, body)) ?? {});
	} catch (error) {
		console.warn("[agent-talk]", request.path, error);
		return json(400, {});
	}
}

/** One request to a teammate's Odin; throws when it is closed or asleep. */
export async function ask(
	key: string,
	path: string,
	body: unknown,
): Promise<Record<string, unknown>> {
	const peer = team().peers[key];
	if (!peer) throw new Error("Not a teammate");
	const publicKey = new Uint8Array(Buffer.from(key, "base64url"));
	const socket = await connectSocket(
		`${peer.relay}/connect/${peerAddress(publicKey)}`,
	);
	const channel = await connectChannel(websocketPipe(socket), {
		me: identity(),
		host: publicKey,
		hello: { v: 1 },
	});
	try {
		const res = await channel.request({
			method: "POST",
			path,
			headers: { "content-type": "application/json" },
			body: new Uint8Array(Buffer.from(JSON.stringify(body))),
		});
		if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
		return JSON.parse(Buffer.from(res.body).toString("utf8"));
	} finally {
		channel.close();
	}
}

let stopHost: (() => void) | null = null;
let hostRelay = "";

/** Keeps my address on the relay open while Agent to agent is on, and resends hellos. */
export async function keepLine(): Promise<void> {
	if (!talkOn()) {
		stopHost?.();
		stopHost = null;
		return;
	}
	const relayUrl = await relay();
	if (!stopHost || hostRelay !== relayUrl) {
		stopHost?.();
		hostRelay = relayUrl;
		stopHost = dialRelay(relayUrl, peerAddress(identity().publicKey), (pipe) =>
			acceptChannel(pipe, {
				me: identity(),
				accept: () => true,
				handle: answer,
			}),
		);
	}
	for (const [key, peer] of Object.entries(team().peers))
		if (!peer.helloSent) await sayHello(key).catch(() => {});
}
