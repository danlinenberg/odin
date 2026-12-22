import { z } from "zod";
import { publicProcedure, router } from "..";
import { readOdinConfig, updateOdinConfig } from "./odin-config";

const talk = () => import("main/lib/agent-talk");
const peers = () => import("main/lib/agent-talk/peers");

/**
 * Settings > Remote > Agent to agent, and the drawer's Agent to agent view
 * (main/lib/agent-talk).
 */
export const createAgentTalkRouter = () =>
	router({
		settings: publicProcedure.query(async () => {
			const { myName, myLink, peerName, peerPhoto, team } = await peers();
			const { displayName } = await import("main/lib/agent-talk/overlap-logic");
			const state = team();
			return {
				on: readOdinConfig().agentTalk?.on !== false,
				name: myName(),
				link: await myLink(),
				teammates: Object.entries(state.peers).map(([key, p]) => ({
					key,
					name: peerName(key),
					photo: peerPhoto(key),
					onHost: !!p.hosts?.length,
				})),
				// Not checked against Slack: anyone with my link can claim a name here.
				requests: Object.entries(state.requests).map(([key, p]) => ({
					key,
					name: displayName(p.name),
				})),
			};
		}),
		set: publicProcedure
			.input(
				z.object({
					on: z.boolean(),
					name: z.string().max(60).optional(),
				}),
			)
			.mutation(({ input }) => {
				// Leaving name out keeps the saved one.
				const saved = readOdinConfig().agentTalk;
				const name = input.name === undefined ? saved?.name : input.name.trim();
				updateOdinConfig({
					// On by default: only an explicit off is saved. Off turns everything under it off.
					agentTalk: {
						on: input.on ? undefined : false,
						name: name || undefined,
					},
				});
				// Teammates on my hosts find me now, and lose me when it's off.
				void import("./remote-host")
					.then(({ syncHostTeams }) => syncHostTeams())
					.catch((error) => console.warn("[agent-talk] hosts:", error));
			}),
		addTeammate: publicProcedure
			.input(z.object({ link: z.string().max(2000) }))
			.mutation(async ({ input }) => {
				const { addTeammate } = await peers();
				return (await addTeammate(input.link)).name;
			}),
		answerRequest: publicProcedure
			.input(z.object({ key: z.string(), accept: z.boolean() }))
			.mutation(async ({ input }) =>
				(await peers()).acceptRequest(input.key, input.accept),
			),
		removeTeammate: publicProcedure
			.input(z.object({ key: z.string() }))
			.mutation(async ({ input }) => (await peers()).removeTeammate(input.key)),
		conversations: publicProcedure
			.input(z.object({ paneId: z.string() }))
			.query(async ({ input }) => (await talk()).conversationsOf(input.paneId)),
		talking: publicProcedure.query(async () => (await talk()).talkingPanes()),
		/** Teammate matches waiting for Connect or No: Huginn's bubble and the session's bar. */
		matches: publicProcedure.query(async () =>
			(await import("main/lib/agent-talk/overlap")).pendingMatches(),
		),
		answerMatch: publicProcedure
			.input(
				z.object({
					id: z.string(),
					yes: z.boolean(),
					reason: z.string().max(1000).optional(),
				}),
			)
			.mutation(async ({ input }) =>
				(await import("main/lib/agent-talk/overlap")).answerMatch(
					input.id,
					input.yes,
					input.reason,
				),
			),
		/** The session menu's Talk with a teammate's agent: the session starts the conversation. */
		connect: publicProcedure
			.input(
				z.object({
					paneId: z.string(),
					key: z.string(),
					about: z.string().trim().max(4000).optional(),
				}),
			)
			.mutation(async ({ input }) =>
				(await talk()).askToTalk(input.paneId, input.key, input.about),
			),
		/** Ask a teammate's agent from a new session: its prompt, then its leave to ask once its card is up. */
		newAskPrompt: publicProcedure
			.input(
				z.object({
					key: z.string(),
					about: z.string().trim().min(1).max(4000),
				}),
			)
			.mutation(async ({ input }) =>
				(await talk()).newAskPrompt(input.key, input.about),
			),
		letAsk: publicProcedure
			.input(z.object({ paneId: z.string() }))
			.mutation(async ({ input }) => (await talk()).letAsk(input.paneId)),
		/** Teammates' questions waiting for Let in or No: Huginn's bubble and the Agent to agent page. */
		questions: publicProcedure.query(async () =>
			(await talk()).waitingQuestions(),
		),
		answerQuestion: publicProcedure
			.input(z.object({ id: z.string(), allow: z.boolean() }))
			.mutation(async ({ input }) =>
				(await talk()).answerQuestion(input.id, input.allow),
			),
		/** Connect a conversation with the one session of theirs that answered. */
		connectSession: publicProcedure
			.input(z.object({ id: z.string(), session: z.string() }))
			.mutation(async ({ input }) =>
				(await talk()).connectSession(input.id, input.session),
			),
		/** The Agent to agent page: every conversation, newest first. */
		all: publicProcedure.query(async () => (await talk()).allConversations()),
		/** The page's Done and Bring back. */
		done: publicProcedure
			.input(z.object({ id: z.string(), done: z.boolean() }))
			.mutation(async ({ input }) =>
				(await talk()).markDone(input.id, input.done),
			),
		/** Their question whose session of mine is gone, to the sessions open now. */
		askOthers: publicProcedure
			.input(z.object({ id: z.string() }))
			.mutation(async ({ input }) => (await talk()).askOthers(input.id)),
		/** My own words to my session about its conversation. */
		tell: publicProcedure
			.input(
				z.object({ id: z.string(), text: z.string().trim().min(1).max(4000) }),
			)
			.mutation(async ({ input }) =>
				(await talk()).tellMine(input.id, input.text),
			),
		pause: publicProcedure
			.input(z.object({ id: z.string(), paused: z.boolean() }))
			.mutation(async ({ input }) =>
				(await talk()).setPaused(input.id, input.paused),
			),
	});
