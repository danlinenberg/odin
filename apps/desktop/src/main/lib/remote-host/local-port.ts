import net from "node:net";

/** Whether `port` on this computer's localhost can be listened on. */
const binds = (port: number) =>
	new Promise<boolean>((resolve) => {
		const server = net.createServer();
		server.once("error", () => resolve(false));
		server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
	});

/** Whether something on this computer takes a connection on `port`. */
export const answers = (port: number, host = "127.0.0.1") =>
	new Promise<boolean>((resolve) => {
		const socket = net.connect(port, host);
		socket.once("connect", () => {
			socket.destroy();
			resolve(true);
		});
		socket.once("error", () => resolve(false));
	});

/**
 * A port nothing on this computer listens on: `wanted` itself when it is free
 * (so a server on the host's port 3000 opens as localhost:3000 here), else
 * any free one. A server here that listens on IPv6 only (::1) or on every
 * address can leave 127.0.0.1 bindable, so `localhost` is asked too.
 */
export async function localPort(wanted = 0): Promise<number> {
	if (wanted && (await binds(wanted)) && !(await answers(wanted, "localhost")))
		return wanted;
	return new Promise((resolve, reject) => {
		const server = net.createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address() as net.AddressInfo;
			server.close(() => resolve(port));
		});
	});
}
