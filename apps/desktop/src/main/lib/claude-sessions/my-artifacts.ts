import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { transcriptOf } from "./claude-sessions";
import { claudePrint } from "./summarize";

/** An artifact on your claude.ai account: yours, or shared with you. */
export interface AccountArtifact {
	title: string;
	url: string;
	/** Last changed, ms; 0 when claude.ai didn't say. */
	at: number;
}

const ARTIFACT_URL = /^https:\/\/claude\.ai\/(?:code\/)?artifact\/[\w-]+$/;

const PROMPT = `List every artifact on my claude.ai account with your list_artifacts tool: my own and the ones shared with me, up to 500. Then answer with ONLY a JSON array, no prose and no code fence, one object per artifact: {"title": string, "url": string, "updated": ISO time or null}. If you have no list_artifacts tool or it fails, answer [].`;

/**
 * What the model answered, as artifacts: the JSON array in it, keeping only
 * entries with a title and a claude.ai artifact url. Anything else is [].
 */
export function parseArtifactList(stdout: string): AccountArtifact[] {
	const start = stdout.indexOf("[");
	const end = stdout.lastIndexOf("]");
	if (start === -1 || end <= start) return [];
	let raw: unknown;
	try {
		raw = JSON.parse(stdout.slice(start, end + 1));
	} catch {
		return [];
	}
	if (!Array.isArray(raw)) return [];
	const seen = new Set<string>();
	const artifacts: AccountArtifact[] = [];
	for (const entry of raw) {
		if (!entry || typeof entry !== "object") continue;
		const { title, url, updated } = entry as Record<string, unknown>;
		if (typeof url !== "string" || !ARTIFACT_URL.test(url) || seen.has(url))
			continue;
		seen.add(url);
		artifacts.push({
			title:
				typeof title === "string" && title.trim() ? title.trim() : "Artifact",
			url,
			at: (typeof updated === "string" && Date.parse(updated)) || 0,
		});
	}
	return artifacts;
}

interface Cache {
	fetchedAt: number;
	artifacts: AccountArtifact[];
}

/** Survives restarts, so opening Library doesn't wait on a model call. */
function defaultCachePath(): string {
	return join(homedir(), ".odin", "account-artifacts.json");
}

/** Asked again after this long. A model call takes seconds and costs tokens. */
const REFRESH_MS = 6 * 60 * 60 * 1000;

let inFlight: Promise<AccountArtifact[]> | null = null;

/**
 * Your claude.ai artifacts, from Claude Code's own artifacts tool through one
 * `claude -p` call on Haiku, cached for REFRESH_MS. Claude.ai has no API Odin
 * can call for this, and Claude Code already holds your sign-in. A failed or
 * empty call keeps the last good list.
 */
export async function accountArtifacts({
	claudeBin = "claude",
	cachePath = defaultCachePath(),
	now = Date.now(),
	timeoutMs = 180_000,
}: {
	claudeBin?: string;
	cachePath?: string;
	now?: number;
	timeoutMs?: number;
} = {}): Promise<{ artifacts: AccountArtifact[]; fetchedAt: number | null }> {
	const cached = await readFile(cachePath, "utf8")
		.then((text) => JSON.parse(text) as Cache)
		.catch(() => null);
	if (cached && now - cached.fetchedAt < REFRESH_MS)
		return { artifacts: cached.artifacts, fetchedAt: cached.fetchedAt };
	inFlight ??= fetchArtifacts(claudeBin, timeoutMs).finally(() => {
		inFlight = null;
	});
	const fresh = await inFlight.catch(() => []);
	if (fresh.length === 0)
		return {
			artifacts: cached?.artifacts ?? [],
			fetchedAt: cached?.fetchedAt ?? null,
		};
	await mkdir(dirname(cachePath), { recursive: true });
	await writeFile(
		cachePath,
		JSON.stringify({ fetchedAt: now, artifacts: fresh }),
	);
	return { artifacts: fresh, fetchedAt: now };
}

async function fetchArtifacts(
	claudeBin: string,
	timeoutMs: number,
): Promise<AccountArtifact[]> {
	const sessionId = randomUUID();
	try {
		const { stdout } = await claudePrint(
			claudeBin,
			[
				"-p",
				PROMPT,
				"--model",
				"haiku",
				"--session-id",
				sessionId,
				"--allowedTools",
				"mcp__claude-artifacts__list_artifacts",
			],
			{ cwd: tmpdir(), timeout: timeoutMs, maxBuffer: 4_000_000 },
		);
		return parseArtifactList(stdout);
	} finally {
		// The call leaves a transcript like any session; it is not one of yours.
		const litter = await transcriptOf(sessionId);
		if (litter) await rm(litter.path, { force: true });
	}
}
