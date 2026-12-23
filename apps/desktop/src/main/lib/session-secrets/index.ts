import { isBringableEnvName } from "../remote-host/local-credentials";
import { sh } from "../remote-host/session";
import { SECRET_MIN_LENGTH } from "./scrub";

/**
 * The secrets you gave each session (scrub.ts), by its card's pane id. In
 * memory only: they end with Odin, and no file or setting holds them. Values
 * leave this module only into the session's own commands (GET /secret/env).
 */
const byPane = new Map<string, Map<string, string>>();

/** Why a session can't ask for a secret by this name, or null. */
export const secretNameProblem = (name: string): string | null =>
	isBringableEnvName(name)
		? null
		: "Use an env var name: letters, digits and _, not starting with a digit or ODIN_.";

export function giveSecret(pane: string, name: string, value: string): void {
	const problem = secretNameProblem(name);
	if (problem) throw new Error(problem);
	if (value.length < SECRET_MIN_LENGTH)
		throw new Error(`A secret needs at least ${SECRET_MIN_LENGTH} characters.`);
	const secrets = byPane.get(pane) ?? new Map<string, string>();
	secrets.set(name, value);
	byPane.set(pane, secrets);
}

/** The names a session has, never a value. */
export const secretNames = (pane: string): string[] => [
	...(byPane.get(pane)?.keys() ?? []),
];

/** A session's secrets as `NAME='value'` lines plus ODIN_SECRET_NAMES; "" when it has none. */
export function secretEnvLines(pane: string): string {
	const secrets = byPane.get(pane);
	if (!secrets?.size) return "";
	const lines = [...secrets].map(([name, value]) => `${name}=${sh(value)}`);
	lines.push(`ODIN_SECRET_NAMES=${sh([...secrets.keys()].join(" "))}`);
	return `${lines.join("\n")}\n`;
}
