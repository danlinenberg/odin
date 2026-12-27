import { expect, test } from "bun:test";
import { join } from "node:path";
import { Terminal } from "@xterm/headless";

/** What a pane shows of tmux's "down one row, same column" (a bare "\n"). */
async function paneShows(translate: boolean | null): Promise<string[]> {
	const term = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
	const script = `
		const { translateNewlines } = await import(${JSON.stringify(join(import.meta.dir, "reconnect.ts"))});
		process.stdin.setRawMode(true);
		${translate === null ? "" : `await translateNewlines(${translate});`}
		process.stdout.write("\\x1b[1;3H\\n1. Own");
		setTimeout(() => process.exit(), 100);
	`;
	const child = Bun.spawn([process.execPath, "-e", script], {
		terminal: { cols: 20, rows: 4, data: (_pty, data) => term.write(data) },
	});
	await child.exited;
	await Bun.sleep(50);
	await new Promise<void>((resolve) => term.write("", resolve));
	return [0, 1].map(
		(row) => term.buffer.active.getLine(row)?.translateToString(true) ?? "",
	);
}

test.skipIf(process.platform === "win32")(
	"text tmux draws one row down keeps its column",
	async () => {
		expect(await paneShows(null)).toEqual(["", "1. Own"]);
		expect(await paneShows(false)).toEqual(["", "  1. Own"]);
		expect(await paneShows(true)).toEqual(["", "1. Own"]);
	},
);
