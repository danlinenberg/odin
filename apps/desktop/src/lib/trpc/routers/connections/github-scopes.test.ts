import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { updateOdinConfig } from "../odin-config";
import { connectionStatuses } from ".";

const originalFetch = globalThis.fetch;
let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "odin-github-scopes-"));
	process.env.ODIN_CONFIG_PATH = join(dir, "odin.json");
	updateOdinConfig({
		githubToken: "gho_main",
		githubLogin: "alex",
		githubAccounts: [{ login: "riley", token: "gho_extra" }],
	});
});
afterEach(() => {
	globalThis.fetch = originalFetch;
	delete process.env.ODIN_CONFIG_PATH;
	rmSync(dir, { recursive: true, force: true });
});

function githubGrants(scopesByToken: Record<string, string>) {
	globalThis.fetch = (async (_url: string, init?: RequestInit) => {
		const bearer = new Headers(init?.headers).get("Authorization") ?? "";
		const token = bearer.replace("Bearer ", "");
		return new Response(
			JSON.stringify({ login: token === "gho_main" ? "alex" : "riley" }),
			{ headers: { "x-oauth-scopes": scopesByToken[token] ?? "" } },
		);
	}) as unknown as typeof fetch;
}

async function githubRow() {
	return (await connectionStatuses()).find((s) => s.provider === "github");
}

test("a main sign-in without workflow asks to reconnect", async () => {
	githubGrants({
		gho_main: "read:org, repo",
		gho_extra: "read:org, repo, workflow",
	});
	expect(await githubRow()).toEqual({
		provider: "github",
		configured: true,
		identity: null,
		error: "Odin needs new permissions - Reconnect as alex",
		accounts: [
			{ login: "alex", ok: false, needsScopes: true },
			{ login: "riley", ok: true, needsScopes: false },
		],
	});
});

test("an extra account without workflow is flagged on its own line only", async () => {
	githubGrants({
		gho_main: "read:org, repo, workflow",
		gho_extra: "read:org, repo",
	});
	expect(await githubRow()).toMatchObject({
		identity: "alex",
		error: null,
		accounts: [
			{ login: "alex", ok: true, needsScopes: false },
			{ login: "riley", ok: false, needsScopes: true },
		],
	});
});
