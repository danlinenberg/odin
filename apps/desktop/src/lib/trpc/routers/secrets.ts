import { giveSecret } from "main/lib/session-secrets";
import { z } from "zod";
import { publicProcedure, router } from "..";

/** The value you typed for a session's secret request. Values only go in, never out. */
export const createSecretsRouter = () =>
	router({
		give: publicProcedure
			.input(
				z.object({ pane: z.string(), name: z.string(), value: z.string() }),
			)
			.mutation(({ input }) => giveSecret(input.pane, input.name, input.value)),
	});
