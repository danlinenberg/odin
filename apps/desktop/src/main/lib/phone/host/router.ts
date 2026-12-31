import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { initTRPC, TRPCError } from "@trpc/server";
import {
	createNameLookup,
	type SlackUser,
	slackUserName,
} from "lib/trpc/routers/slack/name-lookup";
import {
	type GhExec,
	type PullRequestStatus,
	pullRequestState,
} from "lib/trpc/routers/terminal/pr-state";
import { hostPorts } from "main/lib/remote-host/host-service";
import { hostReplyScript } from "main/lib/remote-host/session";
import {
	noActionItems,
	splitActionItems,
} from "renderer/routes/_authenticated/_odin/board/action-items";
import {
	jiraIssue,
	notionPage,
	prLabel,
	pullRequests,
	slackThread,
} from "renderer/routes/_authenticated/_odin/board/brief";
import { imageLines } from "renderer/routes/_authenticated/_odin/board/launch-request";
import { parseScreenMenu } from "renderer/routes/_authenticated/_odin/board/screen-menu";
import { AWAY_DAYS } from "shared/away-tasks";
import { getImageMimeType } from "shared/file-types";
import { recentlyEnded } from "shared/recently-ended";
import type { PaneStatus } from "shared/tabs-types";
import superjson from "superjson";
import { z } from "zod";
import {
	readTranscript,
	tailPrompt,
	tailTurn,
	transcriptTail,
} from "../../claude-sessions/claude-sessions";
import { namedMessages, namedText } from "../mention-names";
import { menuKey, menuKeys, rawKey, terminalText } from "../menu-keys";
import { endedForPhone } from "../phone-use";
import type { Ended } from "../push-send";
import { hostRows, serviceCall } from "./feeds";
import { addTask, doneMarks, markDone } from "./inbox";
import {
	awayBacklog,
	awayLeft,
	type EndedTurn,
	findSession,
	type HostSession,
	hostPaths,
	hostSessions,
	hostStatus,
	markStar,
	phoneUse,
	ranRows,
	readAway,
	readScreen,
	readSnapshot,
	snapshotSentAt,
	starMarks,
	tmux,
} from "./sessions";

/**
 * What the phone server on a remote host answers (phone-host): the sessions
 * running here, their conversations, and a reply typed into one - the part
 * of the phone's API (../router.ts) that needs nothing but this host, so it
 * works with the laptop shut. The names and shapes are the laptop's, so the
 * phone reads either. Each answer says it came from the host (`via`).
 */
const t = initTRPC.create({ transformer: superjson });

const paneInput = z.object({ paneId: z.string().min(1) });

/** The host's name, as the phone shows it. */
const hostName = () => readSnapshot().host || "the remote host";

/** The runner the laptop sent with its task list (remote-host/away). */
const RUNNER = () => `${hostPaths.home}/.odin/night/runner.py`;

/**
 * gh signed in as the account that owns `owner`'s repos. The host service
 * keeps the token and answers with the Mac closed. Its gh wrapper picks the
 * account from the folder's git remote, and this server's folder has none,
 * so the real gh runs here with the owner's token.
 */
async function ghFor(owner: string): Promise<GhExec> {
	const token = await fetch(
		`http://127.0.0.1:${hostPorts(process.getuid?.() ?? 0).service}/token?service=github&owner=${encodeURIComponent(owner)}`,
		{ signal: AbortSignal.timeout(10_000) },
	)
		.then((answer) => (answer.ok ? answer.text() : ""))
		.then((text) => text.trim())
		.catch(() => "");
	const real = join(hostPaths.odin, "bin", "gh");
	const bin = existsSync(real) ? real : "gh";
	return (args, extra) =>
		new Promise((done, fail) =>
			execFile(
				bin,
				args,
				{
					env: { ...process.env, ...(token && { GH_TOKEN: token }), ...extra },
					maxBuffer: 10 * 1024 * 1024,
				},
				(error, stdout) => (error ? fail(error) : done({ stdout })),
			),
		);
}

/** A PR's state and CI, as the Mac asks gh for it. Swapped in tests. */
export const github = {
	state: async (url: string): Promise<PullRequestStatus | null> => {
		const owner = url.match(/^https:\/\/github\.com\/([\w.-]+)\//)?.[1] ?? "";
		return pullRequestState(url, await ghFor(owner)).catch(() => null);
	},
};

/** Runs a shell script as this user; resolves with its exit code. */
export const shell = {
	/**
	 * Starts the laptop's task `key` with the runner. The key goes as an
	 * argument, never into a script, and only a task the laptop sent starts.
	 */
	startTask: (key: string): Promise<{ code: number; out: string }> =>
		new Promise((resolve) => {
			execFile(
				"python3",
				[RUNNER(), "start", key],
				{ timeout: 30_000 },
				(error, stdout) =>
					resolve({
						code: error ? (typeof error.code === "number" ? error.code : 1) : 0,
						out: String(stdout).trim(),
					}),
			);
		}),
	run: (script: string): Promise<number> =>
		new Promise((resolve) => {
			execFile("bash", ["-c", script], { timeout: 30_000 }, (error) =>
				resolve(error ? (typeof error.code === "number" ? error.code : 1) : 0),
			);
		}),
};

const hostNames = createNameLookup();
/** A Slack user's name, through the host service's own Slack connection. */
const slackName = (id: string): Promise<string | null> =>
	hostNames.get(id, async () => {
		const answer = await serviceCall("slack")(
			`users.info?user=${encodeURIComponent(id)}`,
		);
		const body = (await answer.json()) as { ok?: boolean; user?: SlackUser };
		return body.ok ? slackUserName(body.user) : null;
	});

const tail = (sessionId: string) =>
	transcriptTail({ sessionId, root: hostPaths.projects }).catch(() => []);

/**
 * A title for a session the laptop's board never showed this host: the task
 * it was started on here (the runner's ledger), as the phone's Backlog named
 * it; else its first words. A session started here opens with the session
 * template's instructions, so its first words name nothing.
 */
async function titleOf(session: HostSession): Promise<string> {
	if (session.card?.title) return session.card.title;
	const ran = ranRows().find((row) => row.sessionId === session.sessionId);
	if (ran?.title) return ran.title.slice(0, 200);
	const first = (await tail(session.sessionId)).find((m) => m.role === "user");
	const words = first?.text.replace(/\s+/g, " ").trim() ?? "";
	return words ? words.slice(0, 80) : "Session on the remote host";
}

/**
 * The turn that ended here after the laptop last sent its board, if any: its
 * reply asks you something when it left open ACTION ITEMS.
 */
export function endedTurn(
	messages: { role: string; text: string; at: string | null }[],
	sentAt: number,
): EndedTurn {
	const last = messages.at(-1);
	if (last?.role !== "assistant" || !last.at) return null;
	const at = Date.parse(last.at);
	if (at / 1000 <= sentAt) return null;
	const { actions } = splitActionItems(last.text);
	return { asks: !!actions && !noActionItems(actions), at };
}

/**
 * When each session here was first seen asking something (a dialog on its
 * screen, which ends no turn); null for one seen not asking.
 */
export const askedSince = new Map<string, number | null>();

/** When its turn ended or its question came up: here, or as the laptop last said. */
function statusAtOf(
	{ sessionId, card }: HostSession,
	status: PaneStatus,
	ended: EndedTurn,
	now = Date.now(),
): number | null {
	const seen = askedSince.get(sessionId);
	if (status !== "permission") askedSince.set(sessionId, null);
	else if (seen == null)
		askedSince.set(
			sessionId,
			seen === undefined && card?.column === "permission"
				? (card.statusAt ?? now)
				: now,
		);
	return ended?.at ?? askedSince.get(sessionId) ?? card?.statusAt ?? null;
}

async function statusOf(session: HostSession) {
	const [screen, messages] = await Promise.all([
		readScreen(session.tmux),
		tail(session.sessionId),
	]);
	const ended = endedTurn(messages, snapshotSentAt());
	const status = hostStatus(
		screen,
		session.claude,
		session.card?.column,
		ended,
	);
	return { screen, status, statusAt: statusAtOf(session, status, ended) };
}

/** The turns the phone's lock screen counts, for the sessions here (push.ts). */
export async function endedTurns(now = Date.now()): Promise<Ended[]> {
	const used = phoneUse.all();
	const rows = await Promise.all(
		(await hostSessions()).map(async (session) => {
			const { status, statusAt } = await statusOf(session);
			// The phone drove it through this host, or through the laptop before it left.
			const phoneAt = Math.max(
				used[session.sessionId] ?? 0,
				session.card?.phoneAt ?? 0,
			);
			return { session, column: status, statusAt, phoneAt };
		}),
	);
	return Promise.all(
		recentlyEnded(rows, now).map(async (row) => {
			const forPhone = endedForPhone(row.statusAt, row.phoneAt);
			return {
				at: row.statusAt,
				forPhone,
				title: forPhone
					? await namedText(await titleOf(row.session), slackName)
					: undefined,
			};
		}),
	);
}

async function sessionOrThrow(paneId: string) {
	const session = await findSession(paneId);
	if (!session)
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "That session isn't running on the remote host.",
		});
	return session;
}

/** The most an image may weigh to go to the phone as it is, with no ffmpeg here. */
const RAW_IMAGE_MAX = 400 * 1024;

/** Shrinks an image to a small JPEG. Swapped in tests. */
export const images = {
	shrink: (path: string): Promise<Buffer | null> =>
		new Promise((done) =>
			execFile(
				"ffmpeg",
				[
					"-v",
					"error",
					"-i",
					path,
					"-vf",
					"scale='min(480,iw)':-2",
					"-frames:v",
					"1",
					"-q:v",
					"5",
					"-f",
					"image2pipe",
					"-vcodec",
					"mjpeg",
					"-",
				],
				{ encoding: "buffer", timeout: 15_000, maxBuffer: 5 * 1024 * 1024 },
				(error, stdout) => done(error || !stdout.length ? null : stdout),
			),
		),
};

/**
 * The photos a reply from the phone named (uploaded here, server.ts), as
 * thumbnails: shrunk by ffmpeg, or as they are when small and it is missing.
 * By path, so the phone's polls don't read the files again.
 */
const sentThumbs = new Map<string, string | null>();
export async function sentImages(text: string): Promise<string[]> {
	const paths = [...new Set(imageLines(text))]
		.filter((path) =>
			resolve(path).startsWith(`${hostPaths.attachments}${sep}`),
		)
		.slice(0, 4);
	const thumbs = await Promise.all(
		paths.map(async (path) => {
			if (!sentThumbs.has(path)) {
				const small = await images.shrink(path);
				const raw = small
					? null
					: await readFile(path).then(
							(data) => (data.length <= RAW_IMAGE_MAX ? data : null),
							() => null,
						);
				if (sentThumbs.size > 200) sentThumbs.clear();
				sentThumbs.set(
					path,
					small
						? `data:image/jpeg;base64,${small.toString("base64")}`
						: raw
							? `data:${getImageMimeType(path)};base64,${raw.toString("base64")}`
							: null,
				);
			}
			return sentThumbs.get(path) ?? null;
		}),
	);
	return thumbs.filter((url): url is string => url !== null);
}

/** Types one key or line into a session's terminal, byte for byte. */
const typeKey = (target: string, key: string) =>
	tmux.run([
		"send-keys",
		"-t",
		target,
		"-H",
		...[...Buffer.from(key, "utf8")].map((byte) => byte.toString(16)),
	]);

/** Why the phone's tasks can't be taken here: the switch is off, or the Mac's list ran out. */
const noAwayList = (todo: string) =>
	new TRPCError({
		code: "PRECONDITION_FAILED",
		message: awayLeft()
			? `Your Mac is away and hasn't sent its tasks here for ${AWAY_DAYS} days. Open Odin on your Mac to ${todo}.`
			: `Your Mac is away and Tasks with the Mac closed is off. Open Odin on your Mac to ${todo}, and turn it on there (Settings > Remote > Phone) to add and start tasks from here next time.`,
	});

/** The runner's start of a task here, as the phone's answer. */
async function startHere(id: string) {
	const { code, out } = await shell.startTask(id);
	if (code === 4)
		throw new TRPCError({
			code: "PRECONDITION_FAILED",
			message:
				"Your Mac is away and didn't leave this task on the remote host. Open Odin on your Mac to start it.",
		});
	if (code === 6)
		throw new TRPCError({
			code: "PRECONDITION_FAILED",
			message: `Not now: ${out || "the remote host has no room"}. Try again in a minute.`,
		});
	if (code !== 0 || !out)
		throw new TRPCError({
			code: "INTERNAL_SERVER_ERROR",
			message: "The remote host couldn't start it.",
		});
	// The runner prints the session's id.
	const paneId = out.split("\n").pop() as string;
	phoneUse.mark(paneId);
	return {
		paneId,
		via: { host: hostName() },
	};
}

export const hostPhoneRouter = t.router({
	/**
	 * The sessions running here, as board rows. The backlog is what the
	 * laptop sent with Tasks with the Mac closed on, then what the host
	 * fetched itself (feeds.ts); else none: it lives on the laptop.
	 */
	board: t.procedure.query(async () => {
		const stars = starMarks();
		const sessions = await Promise.all(
			(await hostSessions()).map(async (session) => {
				const { status, statusAt } = await statusOf(session);
				const card = session.card;
				return {
					paneId: session.paneId,
					title: await namedText(await titleOf(session), slackName),
					source: card?.source ?? "other",
					column: status,
					contact: card?.contact ?? null,
					tags: card?.tags ?? [],
					remote: card?.remote ?? hostName(),
					connected: true,
					repo: card?.repo ?? null,
					starred: stars.get(session.paneId) ?? card?.starred ?? false,
					statusAt,
					night: card?.night,
					// The laptop's profile it belongs to; null for one started
					// here since, which every profile lists.
					profile: card?.profile ?? null,
				};
			}),
		);
		// The Mac's cards on its other hosts: the phone asks those itself, and
		// names these as unavailable when one doesn't answer.
		const elsewhere = await Promise.all(
			(readSnapshot().sessions ?? [])
				.filter((card) => card.remote && card.remote !== hostName())
				.map(async ({ paneId, title, remote, profile }) => ({
					paneId,
					title: await namedText(title, slackName),
					remote,
					profile,
				})),
		);
		return {
			sessions,
			elsewhere,
			backlog: awayBacklog(
				Date.now(),
				await hostRows(),
				doneMarks().flatMap((mark) => (mark.key ? [mark.key] : [])),
			),
			done: [] as {
				key: string;
				title: string;
				source: string;
				url: string | null;
				at: number;
			}[],
			via: { host: hostName() },
		};
	}),

	/** The Tasks screen's refresh button with the Mac away: the feeds, fetched now. */
	refresh: t.procedure.mutation(async () => {
		await hostRows(Date.now(), true);
		return { via: { host: hostName() } };
	}),

	/** The conversation, its screen, and what it asks: as the laptop's `session`. */
	session: t.procedure.input(paneInput).query(async ({ input }) => {
		const session = await sessionOrThrow(input.paneId);
		// Pasted images stay out (the laptop shrinks those); the photos the
		// phone sent here with a reply show as thumbnails.
		const messages = await namedMessages(
			await Promise.all(
				(await tail(session.sessionId)).map(
					async ({ images: _images, ...message }) => {
						const images =
							message.role === "user" ? await sentImages(message.text) : [];
						return images.length ? { ...message, images } : message;
					},
				),
			),
			slackName,
		);
		const { screen: fullScreen, status } = await statusOf(session);
		const prompt = tailPrompt(session.sessionId);
		const card = session.card;
		return {
			title: await namedText(await titleOf(session), slackName),
			status,
			starred: starMarks().get(session.paneId) ?? card?.starred ?? false,
			details: {
				contact: card?.contact ?? null,
				source: card?.source ?? "other",
				remote: card?.remote ?? hostName(),
				connected: true,
				tags: card?.tags ?? [],
				repo: card?.repo ?? null,
			},
			messages,
			screen: fullScreen
				.split("\n")
				.map((line) => line.trimEnd())
				.filter(Boolean)
				.slice(-14)
				.join("\n"),
			prompt,
			menu: prompt ? null : parseScreenMenu(fullScreen),
			turn: tailTurn(session.sessionId),
			via: { host: hostName() },
		};
	}),

	/**
	 * A reply, typed into the session's Claude here as the laptop types a
	 * board reply into a host session. Its photos and files are the ones the
	 * phone uploaded here (server.ts): named on their own lines above the
	 * text, as the board's chat box names them.
	 */
	reply: t.procedure
		.input(
			paneInput.extend({
				text: z.string().max(20_000),
				paths: z.array(z.string()).max(100).default([]),
				now: z.boolean().default(false),
			}),
		)
		.mutation(async ({ input }) => {
			// Only what the phone uploaded here: a file sent to the laptop
			// before it went away isn't on this host.
			if (
				input.paths.some(
					(path) => !resolve(path).startsWith(`${hostPaths.attachments}${sep}`),
				)
			)
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message:
						"That file went to your Mac, which is away now. Attach it again and send.",
				});
			const text = [...input.paths, input.text.trim()]
				.filter(Boolean)
				.join("\n");
			if (!text) throw new TRPCError({ code: "BAD_REQUEST" });
			const session = await sessionOrThrow(input.paneId);
			phoneUse.mark(session.sessionId);
			const code = await shell.run(
				hostReplyScript(session.sessionId, text, input.now),
			);
			if (code === 3)
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message:
						"This session ended on the remote host. Open Odin on your Mac to resume it.",
				});
			if (code !== 0)
				throw new TRPCError({
					code: "INTERNAL_SERVER_ERROR",
					message: "The remote host couldn't type it in.",
				});
			return { via: { host: hostName() } };
		}),

	/**
	 * The keys a question, plan or menu card answers with, typed into the
	 * session's Claude here as the laptop's board types them: sent as bytes,
	 * so tmux reads none of them as a key name.
	 */
	keys: t.procedure
		.input(paneInput.extend({ keys: menuKeys }))
		.mutation(async ({ input }) => {
			const session = await sessionOrThrow(input.paneId);
			phoneUse.mark(session.sessionId);
			for (const key of input.keys) {
				await typeKey(session.tmux, key);
				await new Promise((resolve) => setTimeout(resolve, 250));
			}
			return { via: { host: hostName() } };
		}),

	/** The session's terminal screen here, as text: as the laptop's `terminal`. */
	terminal: t.procedure.input(paneInput).query(async ({ input }) => {
		const session = await sessionOrThrow(input.paneId);
		return {
			screen: terminalText(await readScreen(session.tmux)),
			via: { host: hostName() },
		};
	}),

	/** One key by name (menu-keys.ts): Enter, Esc, an arrow, Ctrl+C, a digit. */
	key: t.procedure
		.input(paneInput.extend({ key: menuKey }))
		.mutation(async ({ input }) => {
			const session = await sessionOrThrow(input.paneId);
			phoneUse.mark(session.sessionId);
			await typeKey(session.tmux, rawKey(input.key));
			return { via: { host: hostName() } };
		}),

	/**
	 * A star with the Mac away: kept here, shown on this board, and put on
	 * the Mac's board when it next syncs with this host.
	 */
	star: t.procedure
		.input(paneInput.extend({ starred: z.boolean() }))
		.mutation(async ({ input }) => {
			const session = await sessionOrThrow(input.paneId);
			markStar(session.paneId, input.starred);
			return { via: { host: hostName() } };
		}),

	/**
	 * Start on a task the laptop sent (Tasks with the Mac closed): its session
	 * starts here in tmux, and the laptop puts it on the board when it wakes.
	 */
	start: t.procedure
		.input(
			z.object({
				id: z.string().min(1).max(500),
				context: z.string().optional(),
			}),
		)
		.mutation(({ input }) => {
			// The laptop wrote the task's prompt before it left: say so, rather
			// than start without what was typed.
			if (input.context)
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message:
						"Your Mac just went away, and context can't be added here. Clear it to start the task as it is, or put it in a new task.",
				});
			return startHere(input.id);
		}),

	/**
	 * New task on the phone with the Mac away: kept here for the Mac to add to
	 * Tasks when it wakes (inbox.ts), and with Start, started now in the
	 * session template the Mac left. The text goes in as the task's text, as
	 * a reply does. Its photos and files are the ones the phone uploaded here
	 * (server.ts): named on their own lines under the text, where a session
	 * on this host opens them.
	 */
	add: t.procedure
		.input(
			z.object({
				text: z.string().max(20_000),
				paths: z.array(z.string()).max(100).default([]),
				repo: z.string().optional(),
				start: z.boolean().default(false),
				onHost: z.boolean().optional(),
			}),
		)
		.mutation(async ({ input }) => {
			// Only what the phone uploaded here: a file sent to the laptop
			// before it went away isn't on this host.
			if (
				input.paths.some(
					(path) => !resolve(path).startsWith(`${hostPaths.attachments}${sep}`),
				)
			)
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message:
						"That file went to your Mac, which is away now. Attach it again and save.",
				});
			if (!input.text.trim() && !input.paths.length)
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Type the task first.",
				});
			if (!readAway()) throw noAwayList("add it");
			const task = addTask(
				[input.text.trim() || "From my phone", ...input.paths].join("\n\n"),
			);
			return input.start ? startHere(task.key) : { via: { host: hostName() } };
		}),

	/**
	 * Done on a session here with the Mac away: the session ends, and with
	 * Tasks with the Mac closed on, the Mac marks its task done when it wakes
	 * (inbox.ts). Ending it needs nothing from the Mac, so the switch being
	 * off doesn't stop it.
	 */
	done: t.procedure.input(paneInput).mutation(async ({ input }) => {
		const session = await sessionOrThrow(input.paneId);
		const ran = ranRows().find((row) => row.sessionId === session.sessionId);
		// The Mac reads the inbox only with the switch on, so only then is it kept.
		if (readAway())
			markDone({
				key: ran?.key ?? null,
				sessionId: session.sessionId,
				title: await namedText(await titleOf(session), slackName),
				at: Date.now(),
			});
		await tmux.run(["kill-session", "-t", session.tmux]).catch(() => "");
		return { via: { host: hostName() } };
	}),

	/**
	 * Done on a task here with the Mac away: off this backlog now, and the
	 * Mac marks it done when it wakes (inbox.ts).
	 */
	drop: t.procedure
		.input(z.object({ id: z.string().min(1) }))
		.mutation(async ({ input }) => {
			if (!readAway()) throw noAwayList("mark it done");
			const task = awayBacklog(Date.now(), await hostRows()).find(
				(row) => row.id === input.id,
			);
			if (!task)
				throw new TRPCError({ code: "NOT_FOUND", message: "No such task." });
			markDone({
				key: task.id,
				sessionId: "",
				title: task.title,
				at: Date.now(),
			});
			return { via: { host: hostName() } };
		}),

	/** The laptop writes briefs; with it away, there is none. */
	brief: t.procedure.input(paneInput).query(() => null),
	/**
	 * The session's PRs, ticket, thread and page, read from its conversation
	 * here as the laptop reads them. Each PR's state and CI come from gh on
	 * this host, as the laptop gets them; one gh can't read shows as a plain
	 * link. The Jira status stays the laptop's to ask.
	 */
	links: t.procedure.input(paneInput).query(async ({ input }) => {
		const session = await findSession(input.paneId);
		const transcript = session
			? await readTranscript({
					sessionId: session.sessionId,
					root: hostPaths.projects,
				}).catch(() => null)
			: null;
		const source = transcript ? (transcript.links ?? transcript.messages) : [];
		const issue = jiraIssue(source);
		const prs = pullRequests(source).slice(-8);
		const states = await Promise.all(prs.map((pr) => github.state(pr.url)));
		return {
			prs: prs.map((pr, i) => ({
				url: pr.url,
				label: prLabel(pr, states[i]?.title),
				repo: pr.repo.split("/").pop() ?? pr.repo,
				status: states[i],
			})),
			jira: issue && { ...issue, status: null },
			slack: slackThread(source),
			notion: notionPage(source),
			hidden: [] as string[],
		};
	}),
	dismissed: t.procedure.input(paneInput).query((): string[] => []),
	/**
	 * Asked beside the board and on New task, in one batch with what the host
	 * answers: empty here, so the batch still gets its answer with the Mac away.
	 */
	profiles: t.procedure.query(() => ({
		activeId: "",
		profiles: [] as { id: string; name: string }[],
	})),
	host: t.procedure.query(() => null),
	repos: t.procedure.query((): string[] => []),
	screens: t.procedure
		.input(z.object({ have: z.string().max(100), native: z.number().int() }))
		.query(() => null),
});

export type HostPhoneRouter = typeof hostPhoneRouter;
