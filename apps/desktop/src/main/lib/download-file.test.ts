import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadFile } from "./download-file";

const BODY = Buffer.from(Array.from({ length: 100_000 }, (_, i) => i % 251));
const CUT = 60_000;

let server: Server | undefined;
let dir: string | undefined;
afterEach(() => {
	server?.closeAllConnections();
	server?.close();
	if (dir) rmSync(dir, { recursive: true, force: true });
});

/** Serves BODY; `first` answers the first request, later ones honor Range. */
async function download(
	first: (res: ServerResponse) => void,
	{ ranges = true } = {},
) {
	const seen: (string | undefined)[] = [];
	server = createServer((req, res) => {
		seen.push(req.headers.range);
		if (seen.length === 1) return first(res);
		const from = ranges
			? Number(req.headers.range?.match(/bytes=(\d+)-/)?.[1] ?? 0)
			: 0;
		res.writeHead(from ? 206 : 200, {
			"content-length": BODY.length - from,
			etag: '"a"',
		});
		res.end(BODY.subarray(from));
	});
	await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
	dir = mkdtempSync(join(tmpdir(), "download-file-"));
	const path = join(dir, "out");
	const progress: [number, number][] = [];
	const done = downloadFile(
		`http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
		path,
		{
			// Long enough that a busy machine's retry isn't taken for a stall too.
			stallMs: 1_000,
			retryDelayMs: 1,
			onProgress: (...p) => progress.push(p),
		},
	);
	return { done, path, seen, progress };
}

const partial =
	(then: (res: ServerResponse) => void) => (res: ServerResponse) => {
		res.writeHead(200, { "content-length": BODY.length, etag: '"a"' });
		res.write(BODY.subarray(0, CUT), () => setTimeout(() => then(res), 30));
	};

describe("downloadFile", () => {
	test("resumes where a dropped connection stopped", async () => {
		// The socket, not `res`: Bun's res.destroy() can write a header into the body.
		const d = await download(partial((res) => res.socket?.destroy()));
		await d.done;
		expect(readFileSync(d.path).equals(BODY)).toBe(true);
		expect(d.seen).toEqual([undefined, `bytes=${CUT}-`]);
		expect(d.progress.at(-1)).toEqual([BODY.length, BODY.length]);
	});

	test("resumes when the body ends short of its length without an error", async () => {
		const realFetch = globalThis.fetch;
		let calls = 0;
		globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
			if (calls++ > 0) return realFetch(...args);
			return new Response(BODY.subarray(0, CUT), {
				headers: { "content-length": String(BODY.length), etag: '"a"' },
			});
		}) as typeof fetch;
		try {
			const d = await download((res) => {
				res.writeHead(206, { "content-length": BODY.length - CUT });
				res.end(BODY.subarray(CUT));
			});
			await d.done;
			expect(readFileSync(d.path).equals(BODY)).toBe(true);
			expect(d.seen).toEqual([`bytes=${CUT}-`]);
		} finally {
			globalThis.fetch = realFetch;
		}
	});

	test("resumes a connection that goes silent instead of hanging", async () => {
		const d = await download(partial(() => {}));
		await d.done;
		expect(readFileSync(d.path).equals(BODY)).toBe(true);
		expect(d.seen).toEqual([undefined, `bytes=${CUT}-`]);
	});

	test("starts over when the server sends the whole file again", async () => {
		const d = await download(
			partial((res) => res.destroy()),
			{ ranges: false },
		);
		await d.done;
		expect(readFileSync(d.path).equals(BODY)).toBe(true);
	});

	test("does not retry a missing file", async () => {
		const d = await download((res) => res.writeHead(404).end());
		await expect(d.done).rejects.toThrow("Download failed with 404");
		expect(d.seen.length).toBe(1);
	});
});
