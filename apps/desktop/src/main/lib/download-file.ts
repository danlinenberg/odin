import { open } from "node:fs/promises";

const MAX_ATTEMPTS = 10;

/** Worth another try, unlike a 404 or a full disk. */
class LostConnection extends Error {}

function network<T>(request: Promise<T>): Promise<T> {
	return request.catch((error) => {
		throw new LostConnection(
			error instanceof Error ? error.message : String(error),
			{ cause: error },
		);
	});
}

/**
 * Download `url` to `path`, picking up where it stopped when the connection
 * drops or goes silent (a network change, a VPN, the computer sleeping).
 * Fetch alone fails on the first and waits minutes on the second.
 */
export async function downloadFile(
	url: string,
	path: string,
	{
		headers,
		onProgress,
		stallMs = 30_000,
		retryDelayMs = 2_000,
	}: {
		headers?: Record<string, string>;
		onProgress?: (transferredBytes: number, totalBytes: number) => void;
		stallMs?: number;
		retryDelayMs?: number;
	} = {},
): Promise<void> {
	let received = 0;
	let etag: string | null = null;
	const file = await open(path, "a");
	try {
		for (let attempt = 1; ; attempt++) {
			const controller = new AbortController();
			const stall = setTimeout(
				() => controller.abort(new Error("The download stalled")),
				stallMs,
			);
			try {
				const response: Response = await network(
					fetch(url, {
						headers: {
							...headers,
							// Without an etag nothing proves it is still the same file.
							...(received && etag
								? { Range: `bytes=${received}-`, "If-Range": etag }
								: {}),
						},
						signal: controller.signal,
					}),
				);
				if (!response.ok || !response.body) {
					throw new Error(`Download failed with ${response.status}`);
				}
				if (response.status !== 206) {
					await file.truncate(0);
					received = 0;
				}
				etag = response.headers.get("etag");
				const length = Number(response.headers.get("content-length") ?? 0);
				const total = length ? received + length : 0;
				const reader = response.body.getReader();
				for (;;) {
					const { done, value } = await network(reader.read());
					if (done) {
						// A dropped connection can also read as a normal end.
						if (received < total)
							throw new LostConnection("The download ended early");
						return;
					}
					stall.refresh();
					await file.appendFile(value);
					received += value.length;
					onProgress?.(received, total);
				}
			} catch (error) {
				if (!(error instanceof LostConnection) || attempt === MAX_ATTEMPTS) {
					throw error;
				}
			} finally {
				clearTimeout(stall);
			}
			await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
		}
	} finally {
		await file.close();
	}
}
