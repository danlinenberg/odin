import { tmpdir } from "node:os";
import { execWithShellEnv } from "lib/trpc/routers/workspaces/utils/shell-env";

/**
 * The names in Claude's answer to the SDK's `initialize`, by the alias
 * `/model` takes: `{ opus: "Opus 5.6" }`. `overflow` models are the ones
 * Claude's own menu keeps under "More models".
 */
export function parseModelNames(stdout: string): Record<string, string> {
	const names: Record<string, string> = {};
	for (const line of stdout.split("\n")) {
		if (!line.includes('"control_response"')) continue;
		const models = JSON.parse(line)?.response?.response?.models;
		if (!Array.isArray(models)) continue;
		for (const { value, displayName, overflow } of models)
			if (value && displayName && !overflow) names[value] = displayName;
	}
	return names;
}

/**
 * What each model alias stands for in the `claude` installed here. It answers
 * from its own list: no prompt is sent, so it costs nothing.
 */
export async function claudeModelNames(): Promise<Record<string, string>> {
	const { stdout } = await execWithShellEnv(
		"claude",
		[
			"-p",
			"--input-format",
			"stream-json",
			"--output-format",
			"stream-json",
			"--verbose",
			"--no-session-persistence",
			"--strict-mcp-config",
			"--mcp-config",
			'{"mcpServers":{}}',
			"--settings",
			'{"disableAllHooks":true}',
			"--tools",
			"",
		],
		{
			cwd: tmpdir(),
			timeout: 20_000,
			maxBuffer: 5_000_000,
			input: `${JSON.stringify({
				type: "control_request",
				request_id: "models",
				request: { subtype: "initialize" },
			})}\n`,
		},
	);
	return parseModelNames(stdout);
}
