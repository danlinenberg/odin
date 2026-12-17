/**
 * The program a remote session's pane runs (under ELECTRON_RUN_AS_NODE): it
 * logs in to the host over SSM with a one-time key and connects this terminal
 * to the session's tmux session there. argv[2] is the JSON spec's file. The
 * user's tokens come from Odin's local server with a single-use ticket
 * (argv[3]), so they are on no command line.
 */

import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { EC2Client, RebootInstancesCommand } from "@aws-sdk/client-ec2";
import { Client, type SFTPWrapper } from "ssh2";
import { hostLoadCommand, parseHostLoad } from "../../shared/host-load";
import { ODIN_HOME_DIR } from "../lib/app-environment";
import { canRebootInstance, setUpHost } from "../lib/remote-host/aws-instances";
import { hostPorts } from "../lib/remote-host/host-service";
import { hostUpSince, markHostUp } from "../lib/remote-host/host-up";
import {
	attachScript,
	type RemoteFile,
	type RemoteSessionSpec,
	reconnectSpec,
	sendsConversation,
	sentConversation,
	sh,
	stashScript,
} from "../lib/remote-host/session";
import { connectSsh, loginKeyPair } from "../lib/remote-host/ssh";
import { isSshHost } from "../lib/remote-host/ssh-login";
import {
	AWS_DOWN_MESSAGE,
	accessDenied,
	awsAnsweredHtml,
	awsClientConfig,
	hostLabel,
	keyRefused,
	openSsmStream,
	pushOneTimeKey,
	userMissing,
} from "../lib/remote-host/ssm";
import {
	holdForward,
	keepAttached,
	LEAVE_TMUX_SCREEN,
	LOGIN_TIMEOUT_MS,
	MAX_CRASHES,
	retryCopy,
	type StuckChoice,
	settleWithin,
	untilReady,
} from "./reconnect";

/**
 * Odin's local server, read at each use: a restart can bind it to another
 * port, and $ODIN_PORT keeps the one from when this pane started.
 */
function odinPort(): string | undefined {
	try {
		return readFileSync(
			join(ODIN_HOME_DIR, "notifications-port"),
			"utf8",
		).trim();
	} catch {
		return process.env.ODIN_PORT;
	}
}

/**
 * The tunnel listener's port (listenForTunnel), read at each connection: only
 * there does this computer's Odin answer a host, and only with the host
 * user's secret. Never Odin's own port, which asks nothing of its callers.
 */
function tunnelPort(): number | null {
	try {
		// listen.ts TUNNEL_PORT_FILE; that module brings the app's env with it.
		const port = Number.parseInt(
			readFileSync(join(ODIN_HOME_DIR, "tunnel-port"), "utf8"),
			10,
		);
		return Number.isNaN(port) ? null : port;
	} catch {
		return null;
	}
}

const say = (text: string) => process.stderr.write(`\r\nOdin: ${text}\r\n`);

/**
 * The pane's size. With no terminal - the terminal host's pipes on Windows
 * (piped-process.ts) - it comes as ODIN_PTY_COLS/ROWS, then each resize over
 * the IPC channel, passed on as stdout's own "resize".
 */
const piped = {
	cols: Number(process.env.ODIN_PTY_COLS) || 120,
	rows: Number(process.env.ODIN_PTY_ROWS) || 40,
};
process.on("message", (size: { cols?: number; rows?: number }) => {
	if (!size?.cols || !size.rows) return;
	piped.cols = size.cols;
	piped.rows = size.rows;
	process.stdout.emit("resize");
});
process.channel?.unref();
const paneCols = () => process.stdout.columns ?? piped.cols;
const paneRows = () => process.stdout.rows ?? piped.rows;

async function tokens(ticket: string | undefined): Promise<string> {
	if (!ticket || !odinPort()) return "";
	const res = await fetch(
		`http://127.0.0.1:${odinPort()}/remote-host/env?ticket=${encodeURIComponent(ticket)}`,
	).catch(() => null);
	// A used ticket (a pane restored after a restart) only matters for a new
	// session; reattaching needs no tokens.
	return res?.ok ? await res.text() : "";
}

function exec(client: Client, command: string, input: string): Promise<string> {
	return new Promise((resolve, reject) => {
		client.exec(command, (err, stream) => {
			if (err) return reject(err);
			let out = "";
			stream.on("data", (chunk: Buffer) => {
				out += chunk;
			});
			stream.stderr.on("data", (chunk: Buffer) => process.stderr.write(chunk));
			stream.on("close", (code: number) =>
				code === 0 ? resolve(out.trim()) : reject(new Error(`exit ${code}`)),
			);
			stream.end(input);
		});
	});
}

const sftpOf = (client: Client) =>
	new Promise<SFTPWrapper>((resolve, reject) =>
		client.sftp((err, sftp) => (err ? reject(err) : resolve(sftp))),
	);

/**
 * The prompt's laptop files, to where the prompt now says they are. With
 * `tries` (how many times they were sent, this one included) a copy that
 * failed rejects while a new connection may get it there (retryCopy).
 */
async function upload(
	sftp: SFTPWrapper,
	files: RemoteFile[],
	tries?: number,
): Promise<void> {
	for (const dir of [".odin", ".odin/files"])
		await new Promise<void>((resolve) => sftp.mkdir(dir, () => resolve()));
	for (const file of files)
		await new Promise<void>((resolve, reject) =>
			sftp.fastPut(file.local, file.remote, (err) => {
				if (!err) return resolve();
				const failure = `could not copy ${file.local}: ${err.message}`;
				if (tries && retryCopy(err, tries)) return reject(new Error(failure));
				say(`${failure} - going on without it`);
				resolve();
			}),
		);
}

/** The newest copy here of a conversation, or null. */
async function localConversation(sessionId: string): Promise<string | null> {
	const root = join(homedir(), ".claude", "projects");
	let newest: { path: string; mtimeMs: number } | null = null;
	for (const project of await readdir(root).catch(() => [])) {
		const path = join(root, project, `${sessionId}.jsonl`);
		const mtimeMs = await stat(path).then(
			(st) => st.mtimeMs,
			() => -1,
		);
		if (mtimeMs >= 0 && (!newest || mtimeMs > newest.mtimeMs))
			newest = { path, mtimeMs };
	}
	return newest?.path ?? null;
}

/**
 * A resumed conversation goes over from its copy here when the host user
 * doesn't have it (it ran there as another Linux user, or on another host),
 * or has an older one: a session moved here, continued, then moved back
 * found the host's copy from before the move and resumed without everything
 * said here since. Conversations only grow, so the longer copy is the newer.
 * The run script files it (placeConversation).
 */
async function sendConversation(
	client: Client,
	sftp: SFTPWrapper,
	spec: RemoteSessionSpec,
): Promise<void> {
	const sessionId = spec.claudeArgs.match(/--resume (\S+)/)?.[1];
	if (!sessionId) return;
	// The host copy's size in bytes, "" when it has none.
	const there = await exec(
		client,
		`f=$(ls "$HOME"/.claude/projects/*/${sh(`${sessionId}.jsonl`)} 2>/dev/null | head -1); [ -n "$f" ] && wc -c < "$f"; true`,
		"",
	).catch(() => "unknown");
	const local = await localConversation(sessionId);
	if (!local) return;
	const size = await stat(local).then(
		(st) => st.size,
		() => 0,
	);
	if (!sendsConversation(there, size)) return;
	await upload(sftp, [{ local, remote: sentConversation(sessionId) }]);
}

/**
 * The host user's tunnel port (hostPorts), to Odin's tunnel listener on this
 * computer (tunnelPort).
 * Every pane of this user forwards the same port to the same Odin, so one
 * holding it is enough; the others try again in case that one closes.
 */
async function forwardOdin(client: Client): Promise<void> {
	const uid = Number.parseInt(
		await exec(client, "id -u", "").catch(() => ""),
		10,
	);
	if (!odinPort() || Number.isNaN(uid)) return;
	const { tunnel } = hostPorts(uid);
	client.on("tcp connection", (info, accept, reject) => {
		const port = tunnelPort();
		if (info.destPort !== tunnel || !port) return reject();
		const remote = accept();
		const odin = connect(port, "127.0.0.1");
		remote.pipe(odin).pipe(remote);
		odin.on("error", () => remote.end());
		remote.on("error", () => odin.destroy());
	});
	holdForward(client, tunnel);
}

/**
 * Longest one mirror pass may go without a byte before it is given up. Not a
 * cap on the whole pass: a long transcript read again from the start (the
 * copy here was missing or longer than the host's) took more than 30s over a
 * slow connection, every pass was given up and started over, and the chat
 * showed no new messages - and read a message Claude took as Not delivered.
 */
const PASS_MS = 30_000;

/**
 * Claude's transcript on the host, appended into ~/.claude/projects here as
 * it grows, so the chat view, Resume and Task History read it like any
 * local session's. Returns what stops it.
 */
function mirrorTranscript(
	client: Client,
	first: SFTPWrapper,
	spec: RemoteSessionSpec,
): () => void {
	let sftp = first;
	// Set by each pass: a chunk read pushes its time limit back.
	let progress = () => {};
	// Claude files a conversation under its start folder's name; the chat view
	// looks it up by that name, so the copy goes in the same-named folder here.
	let local = "";
	let remote: string | null = null;
	// A pass that outlived its time limit must not write: the next pass has
	// read past it, and a late append would put the same lines in twice.
	let pass = 0;
	let reading: { destroy: () => void } | null = null;
	const tick = async (mine: number) => {
		remote ??=
			(await exec(
				client,
				`ls "$HOME"/.claude/projects/*/${sh(`${spec.pane}.jsonl`)} 2>/dev/null | head -1; true`,
				"",
			).catch(() => "")) || null;
		if (!remote) return;
		local ||= join(
			homedir(),
			".claude",
			"projects",
			basename(dirname(remote)),
			`${spec.pane}.jsonl`,
		);
		const size = await new Promise<number | null>((resolve) =>
			sftp.stat(remote as string, (err, st) =>
				// 2 is SFTP's "no such file"; any other failure is the channel.
				resolve(
					err ? ((err as { code?: number }).code === 2 ? 0 : null) : st.size,
				),
			),
		);
		// The SFTP channel closed while the terminal's stayed up: every stat
		// failed, read as an empty file, and the copy here stopped growing for
		// good. Open a new channel on the same connection for the next pass.
		if (size === null) {
			sftp = await sftpOf(client);
			return;
		}
		const have = await stat(local).then(
			(st) => st.size,
			() => -1,
		);
		if (size === 0 || size === have) return;
		await mkdir(join(local, ".."), { recursive: true });
		// Shorter here means more to append; longer means the host's file was rewritten.
		const start = have > 0 && have < size ? have : 0;
		const chunks: Buffer[] = [];
		await new Promise<void>((resolve) => {
			const stream = sftp
				.createReadStream(remote as string, { start, end: size - 1 })
				.on("data", (chunk: Buffer) => {
					chunks.push(chunk);
					progress();
				})
				.on("error", () => resolve())
				.on("close", () => resolve());
			reading = stream;
		});
		reading = null;
		if (mine !== pass) return;
		const data = Buffer.concat(chunks);
		if (start === 0) await writeFile(local, data);
		else await appendFile(local, data);
	};
	let stopped = false;
	// A dropped connection can leave the stat or the read waiting forever, and
	// the mirror stopped with it: the chat showed no new messages until the
	// pane reconnected. A pass gets PASS_MS; then the next one starts.
	const loop = () => {
		const mine = ++pass;
		let timer: ReturnType<typeof setTimeout> | undefined;
		Promise.race([
			tick(mine),
			new Promise<void>((resolve) => {
				const giveUp = () => {
					pass++;
					reading?.destroy();
					reading = null;
					resolve();
				};
				progress = () => {
					clearTimeout(timer);
					timer = setTimeout(giveUp, PASS_MS);
					timer.unref();
				};
				progress();
			}),
		])
			.catch(() => {})
			.finally(() => {
				clearTimeout(timer);
				if (!stopped) setTimeout(loop, 2000).unref();
			});
	};
	loop();
	return () => {
		stopped = true;
		// A pass still reading must not append once a new connection's mirror
		// has started: the same lines twice made the copy longer than the
		// host's, and the next pass wrote it over from the start.
		pass++;
		reading?.destroy();
		reading = null;
	};
}

/**
 * The host's memory and load every 30s, read over this pane's connection (a
 * channel, not a new SSM session) and sent to Odin, which holds launches to
 * the host while it is low on memory or busy. Returns what stops it.
 */
function reportLoad(
	client: Client,
	instanceId: string,
	overSsh: boolean,
): () => void {
	if (!odinPort()) return () => {};
	const tick = async () => {
		const text = await exec(client, hostLoadCommand(overSsh), "");
		if (!parseHostLoad(text)) return;
		// The raw output, which Odin parses: this helper outlives Odin's
		// restarts, so a change to the parsing reaches its readings too.
		await fetch(`http://127.0.0.1:${odinPort()}/remote-host/load`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ instanceId, text, at: Date.now() }),
		});
	};
	const tickQuietly = () => void tick().catch(() => {});
	tickQuietly();
	const timer = setInterval(tickQuietly, 30_000);
	timer.unref();
	return () => clearInterval(timer);
}

const ssoExpired = (err: unknown) =>
	/SSO session|token (has expired|is expired)|ExpiredToken/i.test(String(err));

const bold = (text: string) => `\x1b[1m${text}\x1b[0m`;

/** AWS SSO sign-in through Odin, which signs in once for every pane waiting on it. */
async function ssoLogin(profile: string | null | undefined): Promise<void> {
	const res = await fetch(
		`http://127.0.0.1:${odinPort()}/remote-host/sso-login?profile=${encodeURIComponent(profile ?? "")}`,
		{ method: "POST" },
	);
	if (!res.ok || !res.body) throw new Error(await res.text());
	// The body is the approval link, then it ends once the user approved.
	for await (const chunk of res.body)
		process.stderr.write(
			`  2. No tab? Open this link and approve: ${Buffer.from(chunk).toString().trim()}\r\n`,
		);
}

/** The profile's AWS credentials work: the user is signed in, here or anywhere else. */
const signedIn = (profile: string | null | undefined) =>
	awsClientConfig({ profile })
		.credentials()
		.then(
			() => true,
			() => false,
		);

/**
 * Resolves true once a sign-in made elsewhere (another pane, a terminal)
 * shows up, checked every few seconds; false after `stop`.
 */
function untilSignedIn(
	profile: string | null | undefined,
	stop: Promise<unknown>,
): Promise<boolean> {
	return new Promise((resolve) => {
		let done = false;
		const tick = async () => {
			if (done) return;
			if (await signedIn(profile)) {
				done = true;
				resolve(true);
			} else if (!done) setTimeout(tick, 5_000).unref();
		};
		setTimeout(tick, 5_000).unref();
		stop.finally(() => {
			done = true;
			resolve(false);
		});
	});
}

/** Enter pressed, or a sign-in made elsewhere found - whichever comes first. */
const enterOrSignedIn = (profile: string | null | undefined) =>
	new Promise<void>((resolve) => {
		process.stdin.setRawMode?.(true);
		process.stdin.resume();
		let finish = () => {};
		const finished = new Promise<void>((r) => {
			finish = r;
		});
		const onData = (key: Buffer) => {
			if (key[0] === 13 || key[0] === 10) finish();
		};
		process.stdin.on("data", onData);
		untilSignedIn(profile, finished).then(finish);
		finished.then(() => {
			process.stdin.off("data", onData);
			process.stdin.pause();
			resolve();
		});
	});

/** Asks the user to approve a new AWS sign-in until they do; the session can't connect before. */
async function signInAgain(spec: RemoteSessionSpec): Promise<void> {
	// Another pane may have signed in already while this one was connecting.
	if (await signedIn(spec.profile)) return;
	for (;;) {
		say(
			bold(
				`Blocked: your AWS sign-in expired, so this session can't reach ${hostLabel(spec)}.`,
			),
		);
		process.stderr.write(
			"  To fix it:\r\n  1. Approve the AWS sign-in in the browser tab Odin just opened.\r\n",
		);
		try {
			const login = ssoLogin(spec.profile);
			// A sign-in made in a terminal or another pane counts too.
			await Promise.race([
				login,
				untilSignedIn(
					spec.profile,
					login.catch(() => {}),
				).then((found) => (found ? undefined : login)),
			]);
			say("AWS sign-in approved - connecting...");
			return;
		} catch (err) {
			say(
				bold(
					"Still blocked: the AWS sign-in was not approved, so this session is not connected.",
				),
			);
			// A sign-in that fails after the link was sent cuts the connection: fetch says only "terminated".
			const reason =
				err instanceof TypeError
					? ""
					: (err instanceof Error ? err.message : String(err)).split("\n")[0];
			process.stderr.write(
				`  ${reason || "It timed out or was cancelled."}\r\n  To fix it:\r\n  1. Press Enter for a new sign-in link, or sign in to AWS anywhere else - Odin sees it and connects.\r\n`,
			);
			await enterOrSignedIn(spec.profile);
			if (await signedIn(spec.profile)) {
				say("AWS sign-in approved - connecting...");
				return;
			}
		}
	}
}

/** Set once the host refused an Instance Connect key: this pane's logins write theirs over SSM. */
let keyOverSsm = false;
/** Set once this pane tried to create its missing Linux user: one try, not one per reconnect. */
let userSetUpTried = false;

/**
 * Creates the session's Linux user on a host that lacks it (a host picked
 * before its user was set up there), as root over SSM - the rights the
 * pane's SSM key push already uses. Fails with what to do instead.
 */
async function setUpMissingUser(
	spec: RemoteSessionSpec,
	target: Parameters<typeof openSsmStream>[0],
): Promise<void> {
	const fix = `Your AWS role needs the permissions in docs/remote-host.md (Who can use a host); ask an administrator to add them.`;
	if (userSetUpTried)
		throw new Error(
			`${hostLabel(spec)} has no Linux user ${spec.user}. ${fix}`,
		);
	userSetUpTried = true;
	say(
		`${hostLabel(spec)} has no Linux user ${spec.user} - setting it up, this takes a few minutes...`,
	);
	await setUpHost(
		{
			profile: target.profile ?? undefined,
			region: target.region ?? undefined,
		},
		spec.instanceId,
		spec.user,
	).catch((err: unknown) => {
		if (accessDenied(err)) throw new NoAccess(spec, err);
		throw new Error(
			`${hostLabel(spec)} has no Linux user ${spec.user}, and setting it up failed (${err instanceof Error ? err.message : String(err)}). ${fix}`,
		);
	});
}

async function login(
	spec: RemoteSessionSpec,
	target: Parameters<typeof openSsmStream>[0],
): Promise<Client> {
	if (isSshHost(spec)) return connectSsh(spec);
	const key = loginKeyPair();
	// An Instance Connect key lasts 60s: pushed before a slow SSM session
	// start, it ran out before the handshake, and every retry did the same
	// ("All configured authentication methods failed"). So it goes once the
	// stream is open; the SSM key lasts 3 minutes and goes first.
	if (keyOverSsm)
		await pushOneTimeKey(target, spec.user, key.public, { overSsm: true });
	const sock = await openSsmStream(target);
	if (!keyOverSsm)
		await pushOneTimeKey(target, spec.user, key.public).catch(
			(err: unknown) => {
				sock.destroy();
				throw err;
			},
		);
	const client = new Client();
	// A failed or closed handshake leaves the SSM plugin running otherwise.
	const ready = untilReady(client, () => sock.destroy());
	client.connect({
		sock,
		username: spec.user,
		privateKey: key.private,
		readyTimeout: 60_000,
		// A connection that died quietly (Wi-Fi changed, the Mac slept) ends
		// within 30s, so the pane reconnects instead of hanging on it.
		keepaliveInterval: 10_000,
		keepaliveCountMax: 3,
	});
	await ready;
	return client;
}

/**
 * AWS refused this login by policy: the role lacks what a host needs
 * (docs/remote-host.md). Retrying cannot help, so the pane stops.
 */
class NoAccess extends Error {
	constructor(spec: RemoteSessionSpec, cause: unknown) {
		super(
			`your AWS role may not log in to ${hostLabel(spec)} as ${spec.user} (${cause instanceof Error ? cause.message : String(cause)}).\r\n  Your AWS role needs the permissions in docs/remote-host.md (Who can use a host); ask an administrator to add them. Then start this session again.`,
		);
	}
}

/**
 * One login with a time limit: a step that never answers (an SSM session
 * start, a key push) ends as a failed try instead of a pane that waits for
 * good. A login that finishes after that is closed.
 */
const loginWithin = (
	spec: RemoteSessionSpec,
	target: Parameters<typeof openSsmStream>[0],
) =>
	settleWithin(
		LOGIN_TIMEOUT_MS,
		`logging in to ${hostLabel(spec)}`,
		login(spec, target),
		(late) => late.end(),
	);

async function connectOnce(
	spec: RemoteSessionSpec,
	target: Parameters<typeof openSsmStream>[0],
): Promise<Client> {
	return loginWithin(spec, target).catch(async (err: unknown) => {
		// An SSH host has no AWS to sign in to, no key to push, no user to set up.
		if (isSshHost(spec)) throw err;
		if (accessDenied(err)) throw new NoAccess(spec, err);
		if (awsAnsweredHtml(err)) throw new Error(AWS_DOWN_MESSAGE);
		if (keyRefused(err) && !keyOverSsm) {
			keyOverSsm = true;
			// Again in full: the SSM key push can find the user missing.
			return connectOnce(spec, target);
		}
		if (userMissing(err)) {
			await setUpMissingUser(spec, target);
			return loginWithin(spec, target);
		}
		if (!ssoExpired(err)) throw err;
		await signInAgain(spec);
		return loginWithin(spec, target);
	});
}

/** The prompt's files reached the host, or were given up on. */
let filesSent = false;
/** Times the prompt's files were sent. */
let fileTries = 0;
/**
 * The session's terminal opened on the host once. Until then nothing started
 * Claude there, so the next try starts the session, not a reconnect to it:
 * resuming a conversation that never began ended the pane.
 */
let opened = false;

/**
 * Attaches this terminal to the session's tmux on the host. Resolves false
 * when the session there ended or you detached from it (tmux exits 0), true
 * when the connection dropped or tmux died (the host ran out of memory).
 */
async function attach(
	client: Client,
	spec: RemoteSessionSpec,
	env: string,
): Promise<boolean> {
	// A host that took the login but stalls after it (out of memory) left the
	// pane on "connecting" for good: these steps had no timeout.
	const { dir, sftp } = await settleWithin(
		60_000,
		"setting up the session",
		(async () => {
			const dir = await exec(client, stashScript, env);
			// The attach script goes over stdin, not on the command line: a long
			// prompt is in it several times, and an exec request over sshd's
			// 256 KB packet limit made sshd drop the connection ("Connection
			// corrupted"), so that pane could never reconnect.
			await exec(
				client,
				`cat > ${sh(`${dir}/attach.sh`)}`,
				attachScript(spec, dir),
			);
			const sftp = await sftpOf(client);
			await forwardOdin(client);
			return { dir, sftp };
		})(),
	).catch((err: unknown) => {
		client.end();
		throw err;
	});
	await sendConversation(client, sftp, spec);
	// Once: a try that ended before this point has them still to send.
	if (!filesSent && spec.files?.length) {
		// A copy cut off (the connection or its SFTP channel closed) left the
		// session starting on a prompt that names a file the host never got.
		// It fails this try instead, and the next connection sends them again.
		await upload(sftp, spec.files, ++fileTries).catch((err: unknown) => {
			client.end();
			throw err;
		});
		filesSent = true;
	}
	const stopMirror = mirrorTranscript(client, sftp, spec);
	const stopLoad = reportLoad(client, spec.instanceId, isSshHost(spec));
	const { stdin, stdout } = process;
	return new Promise((resolve, reject) => {
		const opening = setTimeout(() => {
			client.end();
			reject(new Error("opening the terminal timed out"));
		}, 60_000);
		const pty = {
			term: process.env.TERM ?? "xterm-256color",
			cols: paneCols(),
			rows: paneRows(),
		};
		client.exec(`bash -l ${sh(`${dir}/attach.sh`)}`, { pty }, (err, stream) => {
			clearTimeout(opening);
			if (err) return reject(err);
			opened = true;
			// Only a terminal that opened wakes the host's other waiting panes. A
			// login whose attach then failed woke them all again each time, so
			// none of them ever waited out its retry.
			void markHostUp(spec.instanceId);
			// Only a command that finished sends an exit status; a dropped
			// connection doesn't, and a killed tmux exits non-zero or by signal.
			let exited = false;
			const resize = () => stream.setWindow(paneRows(), paneCols(), 0, 0);
			stdin.setRawMode?.(true);
			stdin.pipe(stream);
			stream.pipe(stdout, { end: false });
			stream.stderr.pipe(process.stderr, { end: false });
			stdout.on("resize", resize);
			// A resize while the channel opened had no stream to go to, and the
			// same size again never fires another one: send it now, or the host
			// keeps drawing at the old width.
			if (paneCols() !== pty.cols || paneRows() !== pty.rows) resize();
			stream.on("exit", (code: number | null) => {
				exited = code === 0;
			});
			// A connection that drops closes the client but not this stream.
			let done = false;
			const end = () => {
				if (done) return;
				done = true;
				stdin.unpipe(stream);
				stdout.off("resize", resize);
				stopMirror();
				stopLoad();
				client.end();
				stdout.write(LEAVE_TMUX_SCREEN);
				resolve(!exited);
			};
			stream.on("close", end);
			client.once("close", end);
		});
	});
}

/** How often a waiting pane looks whether another one got into the host. */
const HOST_UP_POLL_MS = 3_000;

/**
 * Waits `ms`, or until you press R (true) or `back()` says another pane got
 * into the host (false, to try again now). Keys only when `keys`.
 */
const waitOrR = (ms: number, back: () => boolean, keys: boolean) =>
	new Promise<boolean>((resolve) => {
		const { stdin } = process;
		const done = (pressed: boolean) => {
			clearTimeout(timer);
			clearInterval(poll);
			if (!keys) return resolve(pressed);
			stdin.off("data", onKey);
			stdin.pause();
			resolve(pressed);
		};
		const onKey = (key: Buffer) => {
			if (key[0] === 0x72 || key[0] === 0x52) done(true);
		};
		const timer = setTimeout(() => done(false), ms);
		const poll = setInterval(() => back() && done(false), HOST_UP_POLL_MS);
		if (!keys) return;
		stdin.setRawMode?.(true);
		stdin.resume();
		stdin.on("data", onKey);
	});

/**
 * The key you pressed once the pane stopped reconnecting, "retry" once
 * `back()` says another pane got into the host, or "auto" when `ms` passed.
 */
const stuckChoice = (ms: number, back: () => boolean, mayReboot: boolean) =>
	new Promise<StuckChoice>((resolve) => {
		const { stdin } = process;
		const done = (pick: StuckChoice) => {
			clearTimeout(timer);
			clearInterval(poll);
			stdin.off("data", onKey);
			stdin.pause();
			resolve(pick);
		};
		const timer = setTimeout(() => done("auto"), ms);
		const poll = setInterval(() => back() && done("retry"), HOST_UP_POLL_MS);
		const onKey = (key: Buffer) => {
			const pick: StuckChoice | null =
				key[0] === 13 || key[0] === 10
					? "retry"
					: key[0] === 0x66 || key[0] === 0x46
						? "fresh"
						: mayReboot && (key[0] === 0x72 || key[0] === 0x52)
							? "reboot"
							: null;
			if (pick) done(pick);
		};
		stdin.setRawMode?.(true);
		stdin.resume();
		stdin.on("data", onKey);
	});

async function main(): Promise<void> {
	const startedAt = Date.now();
	const arg = process.argv[2] ?? "";
	// A command from before the spec moved to a file carries it as base64.
	const spec = JSON.parse(
		existsSync(arg)
			? readFileSync(arg, "utf8")
			: Buffer.from(arg, "base64").toString(),
	) as RemoteSessionSpec;
	const env = await tokens(process.argv[3]);
	const target = {
		instanceId: spec.instanceId,
		name: spec.name,
		profile: spec.profile,
		region: spec.region,
	};
	// Claude keeps working in tmux on the host while the connection is down;
	// the reconnect's spec resumes it, prompt and all (reconnectSpec).
	const again = reconnectSpec(spec, startedAt);
	// Set as each wait starts: only a pane that got in after it counts.
	let waitingSince = Date.now();
	// This pane's share of the spread when another pane gets in (hostUpSince).
	const wakeDelay = Math.random() * 30_000;
	const back = () => hostUpSince(spec.instanceId, waitingSince, wakeDelay);
	await keepAttached<Client>(
		{
			connect: async () => {
				const client = await connectOnce(spec, target);
				current = client;
				return client;
			},
			attach: (client, _first, fresh) => {
				const now = opened ? again : spec;
				return attach(client, fresh ? { ...now, fresh } : now, env);
			},
			pause: (ms, offerReboot) => {
				waitingSince = Date.now();
				return waitOrR(ms, back, offerReboot);
			},
			reboot: async () => {
				await new EC2Client(awsClientConfig(target)).send(
					new RebootInstancesCommand({ InstanceIds: [spec.instanceId] }),
				);
				say(`rebooting ${hostLabel(spec)} - reconnecting once it is back...`);
				// Its sessions restart there and resume; give it time to boot.
				await new Promise((resolve) => setTimeout(resolve, 60_000));
			},
			mayReboot: async () =>
				!isSshHost(spec) && canRebootInstance(target, spec.instanceId),
			stuck: (reason, tries, retryInMs, mayReboot) => {
				const at = new Date(Date.now() + retryInMs).toLocaleTimeString([], {
					hour: "2-digit",
					minute: "2-digit",
				});
				say(
					bold(
						`Stopped reconnecting to ${hostLabel(spec)} after ${tries} tries (trying again by itself at ${at}): ${reason.replace(/[.\s]+$/, "")}.`,
					),
				);
				process.stderr.write(
					`  Press Enter to try again${mayReboot ? "," : " or"} F to start the session over on the host (it resumes this conversation)${mayReboot ? ", or R to reboot the host" : ""}.\r\n`,
				);
				waitingSince = Date.now();
				return stuckChoice(retryInMs, back, mayReboot);
			},
			say,
			fatal: (err) => err instanceof NoAccess,
		},
		hostLabel(spec),
	);
	process.exit(0);
}

// A Ctrl+C while the pane connects or waits (the chat's stop sends one when
// it can't tell Claude isn't on screen) ended the helper, and the session with
// it, while Claude was still on the host. The pane keeps trying to reconnect;
// closing the session ends it. Attached, keys go to the host as typed.
process.on("SIGINT", () => {});

/** The connection the pane is on, for the crash handler to close. */
let current: Client | undefined;
let crashes = 0;
// An error nothing caught (a timer on a connection that went, a rejected
// promise) ended the helper and the session's pane with it, while Claude kept
// working on the host. The connection is closed instead, so the loop above
// reconnects to it. A helper that keeps crashing (its pane is gone, so every
// write fails) still exits.
process.on("uncaughtException", (err: unknown) => {
	if (++crashes > MAX_CRASHES) process.exit(1);
	const why = (err instanceof Error ? err.message : String(err)).split("\n")[0];
	say(`something went wrong (${why}) - reconnecting...`);
	current?.end();
});

main().catch((err: unknown) => {
	say(`could not connect: ${err instanceof Error ? err.message : String(err)}`);
	process.exit(1);
});
