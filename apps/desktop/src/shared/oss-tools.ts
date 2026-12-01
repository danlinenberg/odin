/**
 * Settings > Advanced > Open-source tools: command-line tools from other
 * projects that Odin installs for its sessions, so there is nothing for the
 * user to install. Each one is a row in OSS_TOOLS; Settings lists them, and
 * the same install script runs on this computer and on a remote host.
 *
 * Adding a tool is one entry here: a pinned release file with its sha256,
 * the commands it brings, and what to run after install and before removal.
 * Every tool so far is a Python package, installed by a uv that Odin
 * downloads into its own folder (with its own Python), so the user's Python,
 * pip and PATH are never touched. A tool of another kind (an npm package, a
 * single binary) needs its own branch in toolInstallScript.
 */
export interface OssTool {
	/** The package's name, as uv knows it. Also its key in Odin. */
	id: string;
	/** As Settings shows it. */
	name: string;
	/** One or two sentences for Settings: what sessions can do with it. */
	description: string;
	homepage: string;
	license: string;
	/** The pinned release. A newer one here shows Update in Settings. */
	version: string;
	/** The release file uv installs (a wheel), and its sha256. */
	url: string;
	sha256: string;
	/** The Python uv gets for it. */
	python: string;
	/** The commands it puts on a session's PATH. */
	bins: string[];
	/** Env every run of those commands gets. */
	env?: Record<string, string>;
	/** Arguments for its first command, run once after install (e.g. to add its skill). */
	setup?: string[];
	/** Arguments for its first command, run before removal, to undo what setup wrote. */
	teardown?: string[];
}

export const OSS_TOOLS: OssTool[] = [
	{
		id: "agent-reach",
		name: "Agent Reach",
		description:
			"Lets sessions search and read YouTube (with subtitles), GitHub, Reddit, X, Bilibili and more, read-only, through one agent-reach command and its skill. Sites that need a sign-in stay off until you ask a session to add one.",
		homepage: "https://github.com/Panniantong/Agent-Reach",
		license: "MIT",
		version: "1.6.1",
		url: "https://github.com/Panniantong/Agent-Reach/releases/download/v1.6.1/agent_reach-1.6.1-py3-none-any.whl",
		sha256: "6a1085cae53118c5f1271ab24041e55ec17c509932612b919208f04d10183acb",
		python: "3.12",
		bins: ["agent-reach"],
		env: { AGENT_REACH_LANG: "en" },
		setup: ["setup"],
		teardown: ["uninstall"],
	},
];

/** The uv Odin downloads to install them, pinned, with each build's sha256. */
const UV_VERSION = "0.13.10";
const UV_BUILDS: [uname: string, target: string, sha256: string][] = [
	[
		"Darwin-arm64",
		"aarch64-apple-darwin",
		"e419bf07533bdbf48795fc793601c834dd79db57a8c49ce8e25cfe3a8639958d",
	],
	[
		"Darwin-x86_64",
		"x86_64-apple-darwin",
		"153e03197588204c04fc4c81cc4bafbfa4280222a385e4ee36a87aeec0ae63b4",
	],
	[
		"Linux-aarch64",
		"aarch64-unknown-linux-gnu",
		"14590f644805a6234ffe071154340669e38137f38e60aa9629690119704107d2",
	],
	[
		"Linux-x86_64",
		"x86_64-unknown-linux-gnu",
		"bf65ac1a0af10f92c522d91ac096c7c0a39657647b155577e7836c2cbbb4526c",
	],
];

/** Where a script works: both are shell words, so "$HOME/..." expands on the machine that runs it. */
export interface ToolPlace {
	/** Odin's tools folder: uv, its Python, the packages and their downloads. */
	root: string;
	/** A folder on the sessions' PATH, for the commands. */
	bin: string;
}

const sh = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/** The lines both scripts start with: the two folders and uv's own, kept apart from the user's. */
function preamble({ root, bin }: ToolPlace): string[] {
	return [
		`root=${root}`,
		`bin=${bin}`,
		`uvdir="$root/uv/${UV_VERSION}"`,
		'export UV_TOOL_DIR="$root/pkgs" UV_TOOL_BIN_DIR="$root/libexec" UV_PYTHON_INSTALL_DIR="$root/python" UV_CACHE_DIR="$root/cache" UV_PYTHON_PREFERENCE=only-managed UV_NO_CONFIG=1',
	];
}

/**
 * A POSIX sh script that installs `tool` (or moves it to this version) with
 * nothing but curl and tar: uv into Odin's folder when it is not there yet,
 * then the package from its checked release file, a small command in `bin`
 * that runs it with Odin's uv and Python, and the tool's own setup. Every
 * download is checked against its pinned sha256 before it is used, and one
 * already there with the right sum is not fetched again. Writes
 * `<root>/<id>.version` last, so a failed run reads as not installed.
 */
export function toolInstallScript(tool: OssTool, place: ToolPlace): string {
	const file = tool.url.slice(tool.url.lastIndexOf("/") + 1);
	const first = tool.bins[0];
	const env = Object.entries(tool.env ?? {}).map(
		([key, value]) => `export ${key}=${sh(value)}`,
	);
	return [
		"set -eu",
		...preamble(place),
		'case "$(uname -s)-$(uname -m)" in',
		...UV_BUILDS.map(
			([uname, target, sum]) =>
				`  ${uname}${uname === "Linux-aarch64" ? "|Linux-arm64" : ""}) uvtarget=${target} uvsum=${sum} ;;`,
		),
		'  *) echo "No uv build for $(uname -s) $(uname -m)" >&2; exit 1 ;;',
		"esac",
		`sum() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }`,
		'fetch() { [ -f "$3" ] && [ "$(sum "$3")" = "$2" ] && return 0; curl -fsSL --retry 3 --retry-all-errors -o "$3" "$1"; [ "$(sum "$3")" = "$2" ] || { rm -f "$3"; echo "Checksum mismatch: $1" >&2; exit 1; }; }',
		'mkdir -p "$root/dl" "$bin"',
		'if [ ! -x "$uvdir/uv" ]; then',
		'  mkdir -p "$uvdir"',
		`  fetch "https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-$uvtarget.tar.gz" "$uvsum" "$root/dl/uv.tar.gz"`,
		'  tar -xzf "$root/dl/uv.tar.gz" -C "$uvdir" --strip-components=1',
		"fi",
		`fetch ${sh(tool.url)} ${tool.sha256} "$root/dl/"${sh(file)}`,
		`"$uvdir/uv" tool install -q --force --python ${sh(tool.python)} "$root/dl/"${sh(file)}`,
		...tool.bins.flatMap((name) => [
			// Unquoted heredoc: the folders are written in, "\\$" stays for the command's own run.
			`cat > "$bin/"${sh(name)} <<ODIN_TOOL`,
			"#!/bin/sh",
			`# Written by Odin: ${tool.name} ${tool.version}, from Odin's own folder. Remove it in Settings > Advanced.`,
			'export UV_TOOL_DIR="$root/pkgs" UV_TOOL_BIN_DIR="$root/libexec" UV_PYTHON_INSTALL_DIR="$root/python" UV_CACHE_DIR="$root/cache" UV_PYTHON_PREFERENCE=only-managed UV_NO_CONFIG=1',
			'export PATH="$uvdir:\\$PATH"',
			...env,
			`exec "$root/libexec/${name}" "\\$@"`,
			"ODIN_TOOL",
			`chmod +x "$bin/"${sh(name)}`,
		]),
		...(tool.setup
			? [`"$bin/"${sh(first)} ${tool.setup.map(sh).join(" ")} >/dev/null`]
			: []),
		`printf '%s\\n' ${sh(tool.version)} > "$root/"${sh(`${tool.id}.version`)}`,
	].join("\n");
}

/**
 * Removes `tool`: its own teardown (what setup wrote outside Odin's folder),
 * the package, its commands and the version mark. uv and its Python stay for
 * the other tools. Never fails on a part that is already gone.
 */
export function toolRemoveScript(tool: OssTool, place: ToolPlace): string {
	const first = tool.bins[0];
	return [
		...preamble(place),
		...(tool.teardown
			? [
					`[ -x "$bin/"${sh(first)} ] && "$bin/"${sh(first)} ${tool.teardown.map(sh).join(" ")} >/dev/null 2>&1`,
				]
			: []),
		`[ -x "$uvdir/uv" ] && "$uvdir/uv" tool uninstall -q ${sh(tool.id)} >/dev/null 2>&1`,
		`rm -f ${tool.bins.map((name) => `"$bin/"${sh(name)}`).join(" ")} "$root/"${sh(`${tool.id}.version`)}`,
	].join("\n");
}
