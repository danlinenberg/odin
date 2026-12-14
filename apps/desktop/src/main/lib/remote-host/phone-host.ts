import type { BoardSnapshot } from "main/lib/phone/host/sessions";
import type { Device } from "main/lib/phone/trust";
import { ownerCheckScript } from "./owner";
import { sh } from "./session";

/**
 * The phone server on the remote host (main/lib/phone/host), put there and
 * kept running by the user's own Odin, as the host user: no sudo, and nothing
 * for the user to install. It is one JavaScript file Odin builds
 * (dist/main/phone-host.js), run by bun, which Odin downloads into
 * ~/.odin/bin when the host has none, pinned by SHA-256 as the GitHub CLI is
 * (session.ts). Odin sends it at each token push while phone access is on
 * (host-tokens), with the board's remote cards and the phones paired with
 * this computer, which the server lets in with no code of their own.
 */

const BUN_VERSION = "1.3.14";
/** bun-linux-<arch>.zip's SHA-256, from that release's SHASUMS256.txt. */
const BUN_SHA256 = {
	"x64-baseline":
		"a063908ae08b7852ca10939bbdc6ceed3ddabce8fb9402dce83d65d73b36e6c7",
	aarch64: "a27ffb63a8310375836e0d6f668ae17fa8d8d18b88c37c821c65331973a19a3b",
} as const;

export const PHONE_HOST_BUN = '"$HOME/.odin/bin/bun"';
const DIR = '"$HOME/.odin/phone-host"';
const SCRIPT = `${DIR}/phone-host.js`;

/** bun in ~/.odin/bin, unless the one there is this version. Unzipped with python3: no unzip needed. */
export const bunInstallScript = [
	`if [ "$(${PHONE_HOST_BUN} --version 2>/dev/null)" != ${BUN_VERSION} ]; then`,
	`  case "$(uname -m)" in aarch64|arm64) a=aarch64; sum=${BUN_SHA256.aarch64};; *) a=x64-baseline; sum=${BUN_SHA256["x64-baseline"]};; esac`,
	"  t=$(mktemp -d)",
	`  curl -fsSL -o "$t/bun.zip" "https://github.com/oven-sh/bun/releases/download/bun-v${BUN_VERSION}/bun-linux-$a.zip" &&`,
	'  echo "$sum  $t/bun.zip" | sha256sum -c --quiet &&',
	`  python3 -c 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' "$t/bun.zip" "$t" &&`,
	`  mkdir -p "$HOME/.odin/bin" && chmod 755 "$t/bun-linux-$a/bun" && mv -f "$t/bun-linux-$a/bun" ${PHONE_HOST_BUN}`,
	'  rm -rf "$t"',
	"fi",
	`[ -x ${PHONE_HOST_BUN} ] || { echo "Odin couldn't download bun for the phone server on this host." >&2; exit 1; }`,
].join("\n");

/** Writes base64 `data` to `path` whole, mode 0600; `$changed` set when it differs. */
const writeIfChanged = (path: string, data: string) =>
	`printf %s ${sh(Buffer.from(data).toString("base64"))} | base64 -d > ${path}.new && if cmp -s ${path}.new ${path}; then rm -f ${path}.new; else mv -f ${path}.new ${path}; changed=1; fi`;

/**
 * Run as the host user, with the server's JavaScript on stdin: installs bun
 * and the script, writes the relay, the laptop's board and its paired phones,
 * and starts the server, or restarts it when the script or the relay changed.
 * The board and the phones need no restart: the server reads the board at
 * each request and the phones at each handshake.
 */
export function phoneHostScript(config: {
	relay: string;
	name: string;
	board: BoardSnapshot;
	phones: Device[];
	/** The phone's stars from the host are on this board: the host drops its copy. */
	starsTaken?: boolean;
	/** This Odin's ids (owner.ts): another Odin user's Linux user never gets its board or phones. */
	owners: string[];
	/**
	 * Agent to agent (phone/host/talk): my teammates and my conversations,
	 * for the server to answer them while this computer is closed. Null
	 * while it is off: the host forgets both.
	 */
	talk?: { team: unknown; conversations: unknown } | null;
}): string {
	// Keys and names only: a phone's push token stays on this computer.
	const phones = config.phones.map(({ key, name, added }) => ({
		key,
		name,
		added,
	}));
	return [
		"umask 077",
		ownerCheckScript(config.owners),
		`mkdir -p ${DIR} && chmod 700 ${DIR}`,
		bunInstallScript,
		"changed=",
		`cat > ${SCRIPT}.new && if cmp -s ${SCRIPT}.new ${SCRIPT}; then rm -f ${SCRIPT}.new; else mv -f ${SCRIPT}.new ${SCRIPT}; changed=1; fi`,
		writeIfChanged(
			`${DIR}/config.json`,
			JSON.stringify({ relay: config.relay, name: config.name }),
		),
		`printf %s ${sh(Buffer.from(JSON.stringify(config.board)).toString("base64"))} | base64 -d > ${DIR}/board.json.new && mv -f ${DIR}/board.json.new ${DIR}/board.json${config.starsTaken ? ` && rm -f ${DIR}/stars.jsonl.taken` : ""}`,
		`printf %s ${sh(Buffer.from(JSON.stringify(phones)).toString("base64"))} | base64 -d > ${DIR}/laptop-devices.json.new && mv -f ${DIR}/laptop-devices.json.new ${DIR}/laptop-devices.json`,
		...(config.talk
			? [
					`printf %s ${sh(Buffer.from(JSON.stringify(config.talk.team)).toString("base64"))} | base64 -d > ${DIR}/agent-team.json.new && mv -f ${DIR}/agent-team.json.new ${DIR}/agent-team.json`,
					`printf %s ${sh(Buffer.from(JSON.stringify(config.talk.conversations)).toString("base64"))} | base64 -d > ${DIR}/agent-talk.json.new && mv -f ${DIR}/agent-talk.json.new ${DIR}/agent-talk.json`,
				]
			: [`rm -f ${DIR}/agent-team.json ${DIR}/agent-talk.json`]),
		// Every server of this user, not only the pid file's: two pushes that
		// overlap can each start one, and the two then take the relay from each
		// other every second or two for as long as they live.
		`pids=; pid=$(cat ${DIR}/server.pid 2>/dev/null); [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && pids=$pid`,
		`for p in $(pgrep -u "$(id -u)" -x bun 2>/dev/null); do [ "$p" = "$pid" ] || ! tr '\\0' ' ' < /proc/$p/cmdline 2>/dev/null | grep -q 'phone-host\\.js serve' || pids="$pids $p"; done`,
		'if [ -n "$pids" ]; then [ -z "$changed" ] && [ "$pids" = "$pid" ] && exit 0; kill $pids; sleep 1; fi',
		`setsid nohup ${PHONE_HOST_BUN} ${SCRIPT} serve > ${DIR}/log 2>&1 < /dev/null &`,
		"true",
	].join("\n");
}

/**
 * The board alone, for a host whose server is already there: a card marked
 * Done or started on this computer reaches the phone's list on the host
 * within a minute, not at the next token push. Nothing on a host with no
 * server yet: the token push installs it.
 */
export const phoneHostBoardScript = (board: BoardSnapshot, owners: string[]) =>
	[
		"umask 077",
		ownerCheckScript(owners),
		`[ -f ${SCRIPT} ] || exit 0`,
		`printf %s ${sh(Buffer.from(JSON.stringify(board)).toString("base64"))} | base64 -d > ${DIR}/board.json.new && mv -f ${DIR}/board.json.new ${DIR}/board.json`,
	].join("\n");

/**
 * Prints the stars the phone set here with this computer away and sets them
 * aside (`.taken`), so a star set meanwhile isn't lost; the send of the board
 * that has them drops what was set aside (phoneHostScript's `starsTaken`).
 */
export const phoneHostStarsScript = `f=${DIR}/stars.jsonl; [ ! -f "$f" ] || { cat "$f" >> "$f.taken" && rm -f "$f"; }; cat "$f.taken" 2>/dev/null; true`;

/** What the server kept of Agent to agent while this computer was closed (phone/host/talk). */
export const phoneHostTalkScript = `cat ${DIR}/agent-talk.json 2>/dev/null; true`;

/** The server's link with no code: its key, the relay, its name. This computer hands it to its phones. */
export const phoneHostInfoScript = `${PHONE_HOST_BUN} ${SCRIPT} info`;

/** Unpairs every phone from the host: a new key there, an empty list. */
export const phoneHostUnpairScript = `[ ! -f ${SCRIPT} ] || ${PHONE_HOST_BUN} ${SCRIPT} unpair`;
