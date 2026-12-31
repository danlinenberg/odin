import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** GitHub connected in the active profile, as far as the first screen asks: a login with no token. */
export function connectGithub(home: string) {
	const file = join(home, ".config", "odin.json");
	const config = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
	const active = config.profiles?.find(
		(each: { id: string }) => each.id === config.activeProfileId,
	);
	if (active) active.config = { ...active.config, githubLogin: "smoke" };
	else config.githubLogin = "smoke";
	mkdirSync(join(home, ".config"), { recursive: true });
	writeFileSync(file, JSON.stringify(config));
}
