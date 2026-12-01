import { expect, test } from "bun:test";
import {
	acceptChannel,
	connectChannel,
	connectSocket,
	generateKeyPair,
	websocketPipe,
} from "@odin/channel";
import { dialRelay } from "main/lib/phone/channel-host";
import { startRelay } from "../../../../../../packages/odin-relay/src/relay";
import { peerAddress } from "./overlap-logic";

test("a teammate's Odin reaches the peer address through the relay; a stranger doesn't", async () => {
	const server = startRelay({ port: 0, hostname: "127.0.0.1" });
	const url = `ws://127.0.0.1:${server.port}`;
	const host = generateKeyPair();
	const teammate = generateKeyPair();
	let from = "";
	const stop = dialRelay(url, peerAddress(host.publicKey), (pipe) =>
		acceptChannel(pipe, {
			me: host,
			accept: (peer) =>
				Buffer.from(peer).equals(Buffer.from(teammate.publicKey)),
			handle: async (request, peer) => {
				from = Buffer.from(peer).toString("hex");
				return { status: 200, headers: {}, body: request.body };
			},
		}),
	);
	const dial = async (me: typeof host) =>
		connectChannel(
			websocketPipe(
				await connectSocket(`${url}/connect/${peerAddress(host.publicKey)}`),
			),
			{ me, host: host.publicKey, hello: { v: 1 } },
		);
	try {
		await new Promise((resolve) => setTimeout(resolve, 300));
		const channel = await dial(teammate);
		const res = await channel.request({
			method: "POST",
			path: "/sessions",
			headers: {},
			body: new Uint8Array(Buffer.from("hi")),
		});
		channel.close();
		expect(Buffer.from(res.body).toString()).toBe("hi");
		expect(from).toBe(Buffer.from(teammate.publicKey).toString("hex"));
		const refused = await dial(generateKeyPair()).then(
			() => false,
			() => true,
		);
		expect(refused).toBe(true);
	} finally {
		stop();
		server.stop(true);
	}
});
