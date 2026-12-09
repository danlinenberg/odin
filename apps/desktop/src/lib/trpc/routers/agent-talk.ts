import { z } from "zod";
import { publicProcedure, router } from "..";
import { readOdinConfig, updateOdinConfig } from "./odin-config";

const talk = () => import("main/lib/agent-talk");
const peers = () => import("main/lib/agent-talk/peers");

/**
 * Settings > Advanced > Agent to agent, and the drawer's Agent to agent view
 * (main/lib/agent-talk).
 */
export const createAgentTalkRouter = () =>
	router({
		settings: publicProcedure.query(async () => {
			const { myName, myLink, team } = await peers();
			const state = team();
			const list = (from: typeof state.peers) =>
				Object.entries(from).map(([key, p]) => ({
					key,
					name: p.name,
					onHost: !!p.hosts?.length,
				}));
			return {
				on: readOdinConfig().agentTalk?.on === true,
				overlap: readOdinConfig().agentTalk?.overlap === true,
				name: myName(),
				link: await myLink(),
				teammates: list(state.peers),
				requests: list(state.requests),
			};
		}),
		set: publicProcedure
			.input(
				z.object({
					on: z.boolean(),
					overlap: z.boolean(),
					name: z.string().max(60).optional(),
				}),
			)
			.mutation(({ input }) => {
				// Leaving name out keeps the saved one.
				const name =
					input.name === undefined
						? readOdinConfig().agentTalk?.name
						: input.name.trim();
				updateOdinConfig({
					// Off turns everything under it off.
					agentTalk:
						input.on || name
							? {
									on: input.on || undefined,
									overlap: (input.on && input.overlap) || undefined,
									name: name || undefined,
								}
							: undefined,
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
		pause: publicProcedure
			.input(z.object({ id: z.string(), paused: z.boolean() }))
			.mutation(async ({ input }) =>
				(await talk()).setPaused(input.id, input.paused),
			),
	});
