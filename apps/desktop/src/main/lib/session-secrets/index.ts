import { safeStorage } from "electron";
import { readOdinConfig, updateOdinConfig } from "lib/trpc/routers/odin-config";
import { isBringableEnvName } from "../remote-host/local-credentials";
import { SECRET_MIN_LENGTH } from "./scrub";

/**
 * The secrets saved in Settings > Advanced > Secrets, per profile, each value
 * encrypted with safeStorage in ~/.odin's config. Values leave this module
 * only into a session's environment, never to the renderer.
 */

const saved = (): Record<string, string> => readOdinConfig().secrets ?? {};

/** The saved names, sorted. */
export const secretNames = (): string[] => Object.keys(saved()).sort();

/** Why `name` and `value` can't be saved, or null. */
export function secretProblem(name: string, value: string): string | null {
	if (!isBringableEnvName(name))
		return "Use an env var name: letters, digits and _, not starting with a digit or ODIN_.";
	if (value.length < SECRET_MIN_LENGTH)
		return `A secret needs at least ${SECRET_MIN_LENGTH} characters.`;
	if (!safeStorage.isEncryptionAvailable())
		return "This computer can't encrypt secrets (no keychain), so Odin won't save one.";
	return null;
}

export function saveSecret(name: string, value: string): void {
	const problem = secretProblem(name, value);
	if (problem) throw new Error(problem);
	updateOdinConfig({
		secrets: {
			...saved(),
			[name]: safeStorage.encryptString(value).toString("base64"),
		},
	});
}

export function removeSecret(name: string): void {
	const { [name]: _gone, ...rest } = saved();
	updateOdinConfig({ secrets: Object.keys(rest).length ? rest : undefined });
}

/**
 * What a session's environment gets: each secret by its name, and
 * ODIN_SECRET_NAMES. {} when there are none or they can't be decrypted. The
 * caller adds CLAUDE_CODE_SHELL_PREFIX, which differs here and on a host.
 */
export function secretEnv(): Record<string, string> {
	const entries = Object.entries(saved());
	if (!entries.length || !safeStorage.isEncryptionAvailable()) return {};
	const env: Record<string, string> = {};
	for (const [name, encrypted] of entries) {
		try {
			env[name] = safeStorage.decryptString(Buffer.from(encrypted, "base64"));
		} catch {
			// Saved under another keychain: left out, the rest still work.
		}
	}
	const names = Object.keys(env);
	return names.length ? { ...env, ODIN_SECRET_NAMES: names.join(" ") } : {};
}
