import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { shell } from "electron";
import { getProcessEnvWithShellPath } from "lib/trpc/routers/workspaces/utils/shell-env";
import * as pty from "node-pty";
import { bundledClaudePath } from "../agent-setup/bundled-claude";
import {
	type ClaudeSignInPrompt,
	claudeOnPath,
	signInPrompt,
} from "./claude-login-output";
import { type ClaudeLogin, parseClaudeLogin } from "./session";

const run = promisify(execFile);

/** The sign-in under way. A new one ends it: two would share the prompt below. */
let running: pty.IPty | null = null;
let prompt: ClaudeSignInPrompt | null = null;
let typeCode: ((code: string) => void) | null = null;

/** What the sign-in under way waits on; null when there is none. */
export function claudeSignInPrompt(): ClaudeSignInPrompt | null {
	return prompt;
}

/** Types the code from the Claude page at Claude's prompt. */
export function submitClaudeCode(code: string): void {
	if (!typeCode || !prompt?.awaitingCode)
		throw new Error("Claude isn't waiting for a code.");
	typeCode(code.trim());
	prompt = { ...prompt, awaitingCode: false };
}

/**
 * A Claude sign-in of the host's own: `claude auth login` with no window, in
 * a throwaway config folder so this computer's own sign-in stays as it is.
 * Claude opens the browser, you approve, and the login's refresh token comes
 * back here. The host signs in with it once and refreshes on its own after
 * that. Unlike `claude setup-token` (inference only), it lets Claude on the
 * host see the plan, so it offers extra usage at a usage limit.
 *
 * The chat and Settings show the link and a box for the code meanwhile
 * (claudeSignInPrompt, submitClaudeCode), for a tab that was closed or can't
 * hand the login back. On Windows Claude opens no browser from the pty and
 * always waits for the code, so there Odin opens the page.
 */
export async function runClaudeLogin(): Promise<ClaudeLogin> {
	const env = await getProcessEnvWithShellPath();
	delete env.ANTHROPIC_API_KEY;
	delete env.CLAUDE_CODE_OAUTH_TOKEN;
	delete env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
	const claude =
		claudeOnPath(env.PATH ?? env.Path ?? "", process.platform).find(
			existsSync,
		) ?? bundledClaudePath();
	if (!claude) throw new Error("Claude Code is not on this computer.");
	const dir = await mkdtemp(join(tmpdir(), "odin-claude-login-"));
	// Claude names its keychain item after the config folder it signed in for.
	const service = `Claude Code-credentials-${createHash("sha256").update(dir.normalize("NFC")).digest("hex").slice(0, 8)}`;
	let own: pty.IPty | null = null;
	try {
		await new Promise<void>((resolve, reject) => {
			running?.kill();
			prompt = null;
			const proc = pty.spawn(claude, ["auth", "login", "--claudeai"], {
				// Wide enough that the sign-in link (about 500 characters) stays on one line.
				cols: 4000,
				rows: 50,
				env: { ...env, CLAUDE_CONFIG_DIR: dir },
			});
			own = proc;
			running = proc;
			let output = "";
			let codeSent = false;
			typeCode = (code) => {
				codeSent = true;
				proc.write(`${code}\r`);
			};
			proc.onData((data) => {
				// Once a code went in, Claude's redraws of its prompt don't ask again.
				if (codeSent || running !== proc) return;
				output = (output + data).slice(-20_000);
				const opened = prompt !== null;
				prompt = signInPrompt(output) ?? prompt;
				if (prompt && !opened && process.platform === "win32")
					void shell.openExternal(prompt.url).catch(() => {});
			});
			const timer = setTimeout(() => {
				proc.kill();
				reject(new Error("No approval in the browser within 5 minutes."));
			}, 5 * 60_000);
			proc.onExit(() => {
				clearTimeout(timer);
				resolve();
			});
		});
		const saved = await run("security", [
			"find-generic-password",
			"-s",
			service,
			"-a",
			userInfo().username,
			"-w",
		])
			.then(({ stdout }) => stdout)
			.catch(() => {
				const file = join(dir, ".credentials.json");
				return readFile(file, "utf8").catch(() => "");
			});
		const login = parseClaudeLogin(saved, randomUUID());
		if (!login) throw new Error("claude auth login ended without a sign-in.");
		return login;
	} finally {
		if (running === own) {
			running = null;
			prompt = null;
			typeCode = null;
		}
		await run("security", ["delete-generic-password", "-s", service]).catch(
			() => {},
		);
		await rm(dir, { recursive: true, force: true });
	}
}
