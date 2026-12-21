import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** An artifact on your claude.ai account: yours, or shared with you. */
export interface AccountArtifact {
	title: string;
	url: string;
	/** Last changed, ms; 0 when claude.ai didn't say. */
	at: number;
}

const ARTIFACT_URL = /^https:\/\/claude\.ai\/(?:code\/)?artifact\/[\w-]+$/;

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

/**
 * Where an Odin session started by Library's "Refresh from claude.ai" writes
 * the list. Claude.ai has no API Odin can call, and a background `claude -p`
 * has no artifacts tool, so the list comes from a normal session.
 */
export function accountArtifactsPath(): string {
	return join(homedir(), ".odin", "account-artifacts.json");
}

/** The last list a refresh wrote, and when; empty before the first refresh. */
export async function accountArtifacts(
	path = accountArtifactsPath(),
): Promise<{ path: string; artifacts: AccountArtifact[]; at: number }> {
	try {
		const [text, info] = await Promise.all([
			readFile(path, "utf8"),
			stat(path),
		]);
		return { path, artifacts: parseArtifactList(text), at: info.mtimeMs };
	} catch {
		return { path, artifacts: [], at: 0 };
	}
}
