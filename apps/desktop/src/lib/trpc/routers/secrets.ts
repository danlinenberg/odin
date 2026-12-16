import {
	removeSecret,
	saveSecret,
	secretNames,
} from "main/lib/session-secrets";
import { z } from "zod";
import { publicProcedure, router } from "..";

/** Settings > Advanced > Secrets. Names only ever come back, never a value. */
export const createSecretsRouter = () =>
	router({
		names: publicProcedure.query(() => secretNames()),
		save: publicProcedure
			.input(z.object({ name: z.string().trim(), value: z.string() }))
			.mutation(({ input }) => saveSecret(input.name, input.value)),
		remove: publicProcedure
			.input(z.object({ name: z.string() }))
			.mutation(({ input }) => removeSecret(input.name)),
	});
