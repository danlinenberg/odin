import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { hostname } from "node:os";
import { join } from "node:path";
import {
	type ChannelRequest,
	type ChannelResponse,
	type Pipe,
	relayId,
	websocketPipe,
} from "@odin/channel";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import express from "express";
import QRCode from "qrcode";
import { WebSocketServer } from "ws";
import { ODIN_HOME_DIR } from "../app-environment";
import { attachments } from "./attachments";
import {
	dialRelay,
	type Handler,
	type RelayState,
	serveChannel,
} from "./channel-host";
import { pushSoon, startPush, stopPush } from "./push";
import { phoneRouter } from "./router";
import {
	accept,
	type Device,
	devices,
	hostKey,
	identity,
	pairingCode,
	removeDevice,
	resetTrust,
	setPush,
} from "./trust";

export type { RelayState };

/**
 * Settings → Remote → Phone: the iPhone app talks to Odin over an
 * end-to-end encrypted channel (docs/phone-encryption.md, packages/odin-channel):
 * on the Wi-Fi at ws://<mac>.local:<port>/channel, and from anywhere through
 * a relay Odin dials out to. Each request that comes out of the channel goes
 * to the phone's HTTP app, which listens on loopback only. Off until you turn
 * it on.
 */

/** Where the switch and the relay address live; a test points it at a temp file. */
export const phoneConfig = { file: join(ODIN_HOME_DIR, "phone.json") };
const PREFERRED_PORT = 4747;

/** `relay` is the user's own relay; without one, Odin's default. */
type Config = { enabled: boolean; relay?: string };

/**
 * The relay phones use away from the Wi-Fi when the user set none. It only
 * forwards encrypted bytes (packages/odin-relay). A test clears it.
 */
export const relayDefaults = { url: "wss://3-76-62-130.sslip.io" };

const relayInUse = (config: Config) => config.relay || relayDefaults.url;

/** The relay Find overlapping work (agent-talk/overlap) listens on: the phones' one. */
export const relayForPeers = () => relayInUse(readConfig());

export type PhoneStatus =
	| { state: "off"; relay?: string; devices: Device[] }
	| { state: "error"; error: string; relay?: string; devices: Device[] }
	| {
			state: "on";
			/** Opens the iPhone app and pairs it; the QR code is the same link. */
			link: string;
			qr: string;
			/** The channel's address on this Wi-Fi. */
			lan: string;
			/** The user's own relay, when set. */
			relay?: string;
			/** The relay in the QR code: the user's, or the default. */
			relayInUse?: string;
			relayState?: RelayState;
			devices: Device[];
	  };

type Running = {
	lan: Server;
	loopback: Server;
	lanUrl: string;
	stopRelay: () => void;
};

let running: Running | null = null;
let failure: string | null = null;
let relayState: RelayState = "connecting";
let usedAt = 0;
/** When a phone last asked this Odin for something, epoch ms; 0 for never. */
export const phoneUsedAt = () => usedAt;
/** Open channels by phone key, so removing a phone cuts it off at once. */
const live = new Map<string, Set<Pipe>>();

/**
 * The remote host's phone server lets in the phones paired here
 * (remote-host/phone-host-sync): a change to the list goes there too.
 * Imported late, as that module reads this one. A test swaps it out, so a
 * test run never reaches a real host.
 */
export const hostSync = {
	soon: () =>
		void import("main/lib/remote-host/phone-host-sync")
			.then(({ syncPhoneHostSoon }) => syncPhoneHostSoon())
			.catch((error) => console.warn("[phone-host] sync:", error)),
};
const syncHostSoon = () => hostSync.soon();

/** Odin's handshake check; a phone new to the list reaches the remote host too. */
function acceptPhone(phone: Uint8Array, hello: Parameters<typeof accept>[1]) {
	const before = devices().length;
	const ok = accept(phone, hello);
	if (ok && devices().length > before) syncHostSoon();
	return ok;
}

const serve = (pipe: Pipe, handle: Handler) =>
	serveChannel(pipe, { identity, accept: acceptPhone }, handle, live);

function readConfig(): Config {
	try {
		return JSON.parse(readFileSync(phoneConfig.file, "utf8")) as Config;
	} catch {
		return { enabled: false };
	}
}

const writeConfig = (config: Config) =>
	writeFileSync(phoneConfig.file, JSON.stringify(config), { mode: 0o600 });

/** A relay address: wss:// anywhere, or ws:// on this machine for testing. */
export function relayUrl(input: string): string | null {
	try {
		const url = new URL(input.trim());
		const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
		if (url.protocol !== "wss:" && !(url.protocol === "ws:" && local))
			return null;
		return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
	} catch {
		return null;
	}
}

function sameToken(given: string, token: string): boolean {
	const a = Buffer.from(given);
	const b = Buffer.from(token);
	return a.length === b.length && timingSafeEqual(a, b);
}

/** The phone's API. Only the channel reaches it, with a token made per run. */
function createApp(token: string) {
	const app = express();
	const authorized: express.RequestHandler = (req, res, next) => {
		const given = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
		if (!sameToken(given, token)) return res.status(401).end();
		next();
	};
	app.use(
		"/trpc",
		authorized,
		createExpressMiddleware({ router: phoneRouter }),
	);
	// A photo or video from the phone: the raw bytes, saved where the desktop
	// composer saves its own. The reply that follows pastes the returned path.
	app.post(
		"/upload",
		authorized,
		express.raw({ type: () => true, limit: "200mb" }),
		async (req, res) => {
			const ext = String(req.query.ext ?? "").toLowerCase();
			if (!/^[a-z0-9]{1,8}$/.test(ext) || !req.body?.length)
				return res.status(400).end();
			await mkdir(attachments.dir, { recursive: true });
			const name = `${Date.now()}-${randomBytes(3).toString("hex")}.${ext}`;
			const path = join(attachments.dir, name);
			await writeFile(path, req.body);
			res.json({ path });
		},
	);
	return app;
}

const localName = () => {
	const name = hostname();
	return name.endsWith(".local") ? name : `${name}.local`;
};

const portOf = (server: Server) => {
	const address = server.address();
	return typeof address === "object" && address ? address.port : 0;
};

const listenOn = (server: Server, port: number, host: string) =>
	new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, host, () => resolve());
	});

const empty = new Uint8Array(0);
const status = (code: number): ChannelResponse => ({
	status: code,
	headers: {},
	body: empty,
});

/**
 * The phone's push token for its lock screen widget (push.ts), kept on its
 * entry in the trusted list: the channel knows which phone sent it, which
 * the loopback app doesn't. An APNs token is hex; the topic is the app's
 * bundle ID, and `seal` the key its notifications' text is encrypted with.
 */
export function savePushToken(phone: Uint8Array, body: Uint8Array): number {
	let token: unknown;
	let topic: unknown;
	let seal: unknown;
	try {
		({ token, topic, seal } = JSON.parse(Buffer.from(body).toString("utf8")));
	} catch {
		return 400;
	}
	if (typeof token !== "string" || !/^[0-9a-f]{64,200}$/.test(token))
		return 400;
	if (typeof topic !== "string" || !/^[A-Za-z0-9.-]{1,155}$/.test(topic))
		return 400;
	if (
		seal !== undefined &&
		(typeof seal !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(seal))
	)
		return 400;
	const key = Buffer.from(phone).toString("base64url");
	const before = devices().find((d) => d.key === key)?.push;
	if (
		before?.token !== token ||
		before.topic !== topic ||
		before.seal !== seal
	) {
		setPush(key, { token, topic, ...(seal && { seal }) });
		// The remote host notifies the phone with this computer away.
		syncHostSoon();
	}
	pushSoon();
	return 204;
}

/** One request out of the channel, to the loopback app. Only its two routes, and the push token. */
function forward(loopbackPort: number, token: string) {
	return async (
		request: ChannelRequest,
		phone: Uint8Array,
	): Promise<ChannelResponse> => {
		if (request.path === "/push-token" && request.method === "POST")
			return status(savePushToken(phone, request.body));
		if (!/^\/(trpc\/|upload\?)/.test(request.path)) return status(404);
		const method = request.method.toUpperCase();
		const asked = Date.now();
		usedAt = asked;
		const response = await fetch(
			`http://127.0.0.1:${loopbackPort}${request.path}`,
			{
				method,
				// Only the content type comes from the phone; the token is ours.
				headers: {
					...(request.headers["content-type"] && {
						"content-type": request.headers["content-type"],
					}),
					authorization: `Bearer ${token}`,
				},
				body:
					method === "GET" || method === "HEAD"
						? undefined
						: request.body.slice(),
			},
		);
		const body = new Uint8Array(await response.arrayBuffer());
		// A slow answer on the Mac's side, to tell it from a slow channel.
		const took = Date.now() - asked;
		if (took > 1_000)
			console.log(`[phone] ${request.path.split("?")[0]} took ${took}ms`);
		return {
			status: response.status,
			headers: {
				"content-type": response.headers.get("content-type") ?? "",
			},
			body,
		};
	};
}

async function start(config: Config): Promise<void> {
	const token = randomBytes(24).toString("base64url");
	const loopback = createServer(createApp(token));
	await listenOn(loopback, 0, "127.0.0.1");
	const handle = forward(portOf(loopback), token);

	// The Wi-Fi side answers one thing: the channel's WebSocket.
	const lan = createServer((_req, res) => res.writeHead(404).end());
	const sockets = new WebSocketServer({ noServer: true, maxPayload: 70_000 });
	lan.on("upgrade", (req, socket, head) => {
		if (req.url !== "/channel") return socket.destroy();
		sockets.handleUpgrade(req, socket, head, (ws) =>
			serve(websocketPipe(ws as unknown as WebSocket), handle),
		);
	});
	// Another Odin (dev beside packaged) may hold the port: take any free one.
	await listenOn(lan, PREFERRED_PORT, "0.0.0.0").catch(() =>
		listenOn(lan, 0, "0.0.0.0"),
	);
	startPush();
	running = {
		lan,
		loopback,
		lanUrl: `ws://${localName()}:${portOf(lan)}/channel`,
		stopRelay: relayInUse(config)
			? dialRelay(
					relayInUse(config),
					relayId(identity().publicKey),
					(pipe) => serve(pipe, handle),
					(state) => {
						relayState = state;
					},
				)
			: () => {},
	};
}

async function stop(): Promise<void> {
	const was = running;
	running = null;
	if (!was) return;
	stopPush();
	was.stopRelay();
	for (const set of live.values()) for (const pipe of set) pipe.close();
	live.clear();
	was.lan.closeAllConnections();
	await Promise.all(
		[was.lan, was.loopback].map(
			(server) => new Promise((resolve) => server.close(resolve)),
		),
	);
}

export async function phoneStatus(): Promise<PhoneStatus> {
	const config = readConfig();
	const { relay } = config;
	const inUse = relayInUse(config);
	const list = devices();
	if (failure) return { state: "error", error: failure, relay, devices: list };
	if (!running) return { state: "off", relay, devices: list };
	const params = new URLSearchParams({
		k: hostKey(),
		c: pairingCode(),
		l: running.lanUrl,
	});
	if (inUse) params.set("r", inUse);
	const link = `odin://pair?${params}`;
	return {
		state: "on",
		link,
		qr: await QRCode.toDataURL(link, { margin: 1, width: 220 }),
		lan: running.lanUrl,
		relay,
		relayInUse: inUse || undefined,
		relayState: inUse ? relayState : undefined,
		devices: list,
	};
}

async function restart(config: Config): Promise<PhoneStatus> {
	writeConfig(config);
	await stop();
	failure = null;
	if (config.enabled)
		await start(config).catch((error: Error) => {
			failure = error.message;
		});
	return phoneStatus();
}

/** On: the remote host's phone server is set up or brought up to date too. */
export async function setPhoneEnabled(enabled: boolean): Promise<PhoneStatus> {
	const status = await restart({ ...readConfig(), enabled });
	if (enabled) syncHostSoon();
	return status;
}

/** The user's own relay, or "" for Odin's default. Throws on one that isn't wss://. */
export async function setPhoneRelay(input: string): Promise<PhoneStatus> {
	const relay = input.trim() ? relayUrl(input) : undefined;
	if (relay === null)
		throw new Error("The relay address must start with wss://");
	return restart({ ...readConfig(), relay });
}

/** Cuts a phone off: off the list, and its open channels closed. */
export async function removePhone(key: string): Promise<PhoneStatus> {
	removeDevice(key);
	for (const pipe of live.get(key) ?? []) pipe.close();
	live.delete(key);
	syncHostSoon();
	return phoneStatus();
}

/** Unpairs every phone: a new key for Odin, so old QR codes are useless too. */
export async function unpairAllPhones(): Promise<PhoneStatus> {
	await stop();
	await resetTrust();
	return restart(readConfig());
}

/** Phone access is on in Settings. */
export const phoneEnabled = () => readConfig().enabled;

/** The relay phones reach this Odin through, which the remote host's server dials too. */
export const phoneRelay = () => relayInUse(readConfig());

export function startPhone(): void {
	if (readConfig().enabled) void setPhoneEnabled(true);
}
