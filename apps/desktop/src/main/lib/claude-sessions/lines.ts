import { open } from "node:fs/promises";

/**
 * One pass over a transcript that several readers share: each line is split
 * once and JSON-parsed at most once, however many readers look at it. The
 * board reads nine things off a live session's transcript; each used to split
 * and parse the whole file again.
 */
export interface LineReader {
	/** `entry()` parses the line on first call; undefined when it isn't JSON. */
	line(raw: string, entry: () => unknown): void;
}

export function feedLine(raw: string, readers: LineReader[]): void {
	let parsed = false;
	let value: unknown;
	const entry = () => {
		if (!parsed) {
			parsed = true;
			try {
				value = JSON.parse(raw);
			} catch {
				value = undefined;
			}
		}
		return value;
	};
	for (const reader of readers) reader.line(raw, entry);
}

export function feedLines(jsonl: string, ...readers: LineReader[]): void {
	for (const raw of jsonl.split("\n")) feedLine(raw, readers);
}

/** How much of a file `feedFile` holds at a time. */
const FEED_CHUNK = 8 * 1024 * 1024;

/**
 * `feedLines` over a file read in chunks, so a 300MB transcript never sits in
 * memory whole: a whole-file read, split and parse took ~1GB per transcript,
 * and a board of cards reading them at once ran the main process out of heap.
 * `afterChunk` runs after each chunk's lines, for a caller to drain what its
 * readers kept. A last line without its newline is fed too.
 */
export async function feedFile(
	path: string,
	readers: LineReader[],
	afterChunk?: () => void,
): Promise<void> {
	const file = await open(path, "r");
	try {
		let tail = Buffer.alloc(0);
		while (true) {
			const chunk = Buffer.allocUnsafe(FEED_CHUNK);
			const { bytesRead } = await file.read(chunk, 0, FEED_CHUNK, null);
			if (!bytesRead) break;
			const bytes = tail.length
				? Buffer.concat([tail, chunk.subarray(0, bytesRead)])
				: chunk.subarray(0, bytesRead);
			// A newline byte never sits inside a multi-byte character.
			const end = bytes.lastIndexOf(0x0a);
			tail = Buffer.from(bytes.subarray(end + 1));
			if (end >= 0) {
				feedLines(bytes.toString("utf8", 0, end), ...readers);
				afterChunk?.();
			}
		}
		if (tail.length) {
			feedLines(tail.toString("utf8"), ...readers);
			afterChunk?.();
		}
	} finally {
		await file.close();
	}
}
