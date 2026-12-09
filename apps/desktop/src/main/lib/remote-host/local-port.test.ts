import { expect, test } from "bun:test";
import net from "node:net";
import { localPort } from "./local-port";

const listen = (port: number) =>
	new Promise<net.Server>((resolve) => {
		const server = net.createServer();
		server.listen(port, "127.0.0.1", () => resolve(server));
	});

test("the host's port number is kept on this computer when it is free, and swapped for a free one when taken", async () => {
	const wanted = await localPort();
	expect(wanted).toBeGreaterThan(0);
	expect(await localPort(wanted)).toBe(wanted);

	const taken = await listen(wanted);
	const other = await localPort(wanted);
	expect(other).not.toBe(wanted);
	expect(other).toBeGreaterThan(0);
	await new Promise((resolve) => taken.close(resolve));
});
