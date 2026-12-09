import {
	installOssTool,
	listOssTools,
	removeOssTool,
} from "main/lib/oss-tools";
import { z } from "zod";
import { publicProcedure, router } from "..";

const toolInput = z.object({ id: z.string() });

/** Settings > Advanced > Open-source tools (shared/oss-tools). */
export const createOssToolsRouter = () =>
	router({
		list: publicProcedure.query(() => listOssTools()),
		install: publicProcedure
			.input(toolInput)
			.mutation(({ input }) => installOssTool(input.id)),
		remove: publicProcedure
			.input(toolInput)
			.mutation(({ input }) => removeOssTool(input.id)),
	});
