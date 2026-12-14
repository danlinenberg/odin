import {
	hostLink,
	hostTrust,
	pairingLink,
	startHostServer,
	unpairHost,
} from "main/lib/phone/host/server";
import { setHostTrust, talkFromSession } from "main/lib/phone/host/talk";

/**
 * The phone server on a remote host (main/lib/phone/host). Odin on the laptop
 * puts this file in the host user's ~/.odin/phone-host and runs it there:
 * `serve` keeps it answering phones; `link` prints the pairing link the laptop
 * shows as a QR code; `info` prints it without a code, for phones the laptop
 * vouches for; `unpair` forgets every phone; `talk <conversation> <text>` sends a
 * session's reply to a teammate's agent with the computer closed.
 */
const command = process.argv[2] ?? "serve";
if (command === "link") {
	process.stdout.write(`${pairingLink()}\n`);
} else if (command === "info") {
	process.stdout.write(`${hostLink()}\n`);
} else if (command === "unpair") {
	await unpairHost();
} else if (command === "talk") {
	// A session here replying to a teammate's agent with the computer closed.
	setHostTrust(hostTrust());
	const [id = "", ...words] = process.argv.slice(3);
	process.stdout.write(`${await talkFromSession(id, words.join(" "))}\n`);
} else if (command === "serve") {
	const server = startHostServer();
	if (!server) {
		console.log("[phone-host] already running");
		process.exit(0);
	}
	console.log("[phone-host] serving");
	for (const signal of ["SIGINT", "SIGTERM"] as const)
		process.on(signal, () => {
			server.stop();
			process.exit(0);
		});
} else {
	console.error(`Unknown command: ${command}`);
	process.exit(2);
}
