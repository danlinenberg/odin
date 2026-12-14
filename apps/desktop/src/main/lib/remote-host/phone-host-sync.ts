import { readFileSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import { appState } from "main/lib/app-state";
import { askRenderer } from "main/lib/notifications/server";
import {
	type BoardSnapshot,
	parseStars,
	type SnapshotCard,
} from "main/lib/phone/host/sessions";
import { saveHostLink } from "main/lib/phone/host-link";
import { phoneEnabled, phoneRelay } from "main/lib/phone/server";
import { devices } from "main/lib/phone/trust";
import { loadSessions } from "main/lib/tray";
import { profileOf } from "shared/odin-profile";
import type { PaneStatus } from "shared/tabs-types";
import type { Client } from "ssh2";
import {
	activeProfileId,
	readOdinConfig,
} from "../../../lib/trpc/routers/odin-config";
import { hostOwners } from "./owner";
import {
	phoneHostBoardScript,
	phoneHostInfoScript,
	phoneHostScript,
	phoneHostStarsScript,
	phoneHostTalkScript,
	phoneHostUnpairScript,
} from "./phone-host";
import { connectHost, type HostLogin, runOnHost } from "./ssh";

/**
 * Keeps the phone server on the remote host (phone-host.ts) installed,
 * running and told the board and this computer's paired phones, from this
 * computer's Odin. Its code-less link comes back here (host-link.ts), for
 * the phones to reach it with no second QR code.
 */

type Host = HostLogin & { name?: string };

const hostName = (host: Host) => host.name || host.instanceId;

/** The server's JavaScript, built beside the main process (electron.vite.config). */
const bundle = () =>
	readFileSync(join(app.getAppPath(), "dist", "main", "phone-host.js"), "utf8");

/**
 * This computer's remote cards, with their Claude sessions: titles and tags
 * for the host's board, and each card's profile, for the phone to show one
 * profile's sessions with this computer away. `stars` are the phone's from
 * the host (below): the window saves a star a beat after it sets it, so they
 * stand over what the panes say. Each card's column is the one the board
 * shows (`card-flags`): the pane's own status files a turn that ended on open
 * action items as Final Review, and the host would show it so with this
 * computer away.
 */
async function boardSnapshot(
	host: Host,
	stars: Map<string, boolean>,
): Promise<BoardSnapshot> {
	const panes = appState.data.tabsState.panes ?? {};
	const sessions: SnapshotCard[] = [];
	const columns = await boardColumns();
	for (const row of await loadSessions(true, null)) {
		const pane = panes[row.paneId];
		if (row.remote && pane?.claudeSessionId)
			sessions.push({
				...row,
				column: columns[row.paneId] ?? row.column,
				starred: stars.get(row.paneId) ?? row.starred,
				sessionId: pane.claudeSessionId,
				profile: profileOf(pane.odinProfile),
			});
	}
	return { host: hostName(host), sessions };
}

/** The board window's column per card; {} when the window is closed or slow. */
async function boardColumns(): Promise<Record<string, PaneStatus>> {
	try {
		const flags = JSON.parse(
			(await askRenderer("card-flags", {}, 4_000)) ?? "{}",
		) as Record<string, { column?: PaneStatus }>;
		return Object.fromEntries(
			Object.entries(flags).flatMap(([paneId, flag]) =>
				flag.column ? [[paneId, flag.column]] : [],
			),
		);
	} catch {
		return {};
	}
}

/**
 * The stars the phone set on the host with this computer away, put on the
 * board here as a star tapped on the phone is. A window that is closed takes
 * none: they stay on the host for the next sync.
 */
async function takeStars(client: Client): Promise<Map<string, boolean>> {
	const stars = parseStars(
		await runOnHost(client, phoneHostStarsScript).catch(() => ""),
	);
	for (const [paneId, starred] of stars) {
		const answer = await askRenderer("star", {
			paneId,
			starred: String(starred),
		}).catch(() => undefined);
		if (answer == null) return new Map();
	}
	return stars;
}

/**
 * Agent to agent for the host's server (phone/host/talk), or null while it is
 * off: the turns it kept while this computer was closed come in here first,
 * then my team and conversations go back. A turn that reaches the host
 * between the two is lost to this computer's copy.
 * shortcut: no lock across the read and the write; upgrade when a lost turn shows up.
 */
async function talkForHost(
	client: Client,
): Promise<{ team: unknown; conversations: unknown } | null> {
	const { talkOn, team, myName } = await import("../agent-talk/peers");
	if (!talkOn()) return null;
	const { syncHostConversations } = await import("../agent-talk");
	const { relayForPeers } = await import("main/lib/phone/server");
	const hostLog = await runOnHost(client, phoneHostTalkScript).catch(() => "");
	return {
		team: {
			name: myName(),
			relay: relayForPeers(),
			peers: Object.fromEntries(
				Object.entries(team().peers).map(([key, p]) => [
					key,
					{ name: p.name, relay: p.relay, hostKeys: p.hostKeys ?? [] },
				]),
			),
		},
		conversations: syncHostConversations(hostLog),
	};
}

/**
 * Installs or updates the server, sends the board and the paired phones,
 * starts it, and keeps its link for the phones. Throws when phone access is
 * off: there are no phones to send.
 */
export async function sendPhoneHost(host: Host, client: Client): Promise<void> {
	const relay = phoneRelay();
	if (!phoneEnabled() || !relay) throw new Error("Turn on Phone access first.");
	const stars = await takeStars(client);
	await runOnHost(
		client,
		phoneHostScript({
			relay,
			name: hostName(host),
			board: await boardSnapshot(host, stars),
			starsTaken: stars.size > 0,
			phones: devices(),
			owners: hostOwners(),
			talk: await talkForHost(client),
		}),
		bundle(),
	);
	const link = (await runOnHost(client, phoneHostInfoScript)).trim();
	if (!link.startsWith("odin://pair?"))
		throw new Error("The remote host gave no link for the phone.");
	saveHostLink(host.instanceId, link, activeProfileId());
}

/** At each token push: the server kept current while phone access is on. */
export async function syncPhoneHost(host: Host, client: Client): Promise<void> {
	if (!phoneEnabled()) return;
	await sendPhoneHost(host, client).catch((error) =>
		console.warn("[phone-host] sync:", error),
	);
}

/** The cards last sent to each host (instance id), as text: the same board isn't sent twice. */
const sentBoards = new Map<string, string>();

/**
 * The board, to every host whose copy is out of date. The token push sends
 * it every half hour; between two of them a session marked Done or started
 * here would stay on, or off, the phone's list with this computer away. A
 * host that can't be reached is tried again at the next call. Answers whether
 * every host has this board now.
 */
export async function syncPhoneBoards(hosts: Host[]): Promise<boolean> {
	if (!phoneEnabled() || !hosts.length) return true;
	const { sessions } = await boardSnapshot(hosts[0], new Map());
	const cards = JSON.stringify(sessions);
	return Promise.all(
		hosts
			.filter((host) => sentBoards.get(host.instanceId) !== cards)
			.map(async (host) => {
				const client = await connectHost(host);
				try {
					await runOnHost(
						client,
						phoneHostBoardScript(
							{ host: hostName(host), sessions },
							hostOwners(),
						),
					);
					sentBoards.set(host.instanceId, cards);
				} finally {
					client.end();
				}
			}),
	).then(
		() => true,
		(error) => {
			console.warn("[phone-host] board:", error);
			return false;
		},
	);
}

let soon: ReturnType<typeof setTimeout> | null = null;

/**
 * A phone paired with or removed from this computer: the host hears it now,
 * not at the next token push. A few changes in a row make one trip.
 */
export function syncPhoneHostSoon(): void {
	if (soon) clearTimeout(soon);
	soon = setTimeout(() => {
		soon = null;
		const host = readOdinConfig().remoteHost;
		if (!host || !phoneEnabled()) return;
		void (async () => {
			const client = await connectHost(host);
			try {
				await sendPhoneHost(host, client);
			} finally {
				client.end();
			}
		})().catch((error) => console.warn("[phone-host] sync:", error));
	}, 2_000);
}

/** Unpair all reaches the host's phones too. */
export async function unpairPhoneHost(host: Host): Promise<void> {
	const client = await connectHost(host);
	try {
		await runOnHost(client, phoneHostUnpairScript);
		if (phoneEnabled()) await sendPhoneHost(host, client);
	} finally {
		client.end();
	}
}
