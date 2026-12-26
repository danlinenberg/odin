import { observable } from "@trpc/server/observable";
import {
	type AutoUpdateStatusEvent,
	autoUpdateEmitter,
	checkForUpdates,
	checkForUpdatesInteractive,
	dismissUpdate,
	getUpdateStatus,
	installUpdate,
	updatesWhenIdle,
} from "main/lib/auto-updater";
import { z } from "zod";
import { publicProcedure, router } from "../..";
import { updateOdinConfig } from "../odin-config";

export const createAutoUpdateRouter = () => {
	return router({
		subscribe: publicProcedure.subscription(() => {
			return observable<AutoUpdateStatusEvent>((emit) => {
				emit.next(getUpdateStatus());

				const onStatusChanged = (event: AutoUpdateStatusEvent) => {
					emit.next(event);
				};

				autoUpdateEmitter.on("status-changed", onStatusChanged);

				return () => {
					autoUpdateEmitter.off("status-changed", onStatusChanged);
				};
			});
		}),

		getStatus: publicProcedure.query(() => {
			return getUpdateStatus();
		}),

		check: publicProcedure.mutation(() => {
			checkForUpdates();
		}),

		checkInteractive: publicProcedure.mutation(() => {
			checkForUpdatesInteractive();
		}),

		install: publicProcedure.mutation(() => {
			void installUpdate();
		}),

		/** Settings > Advanced: install a new release while Odin is fully idle. */
		getWhenIdle: publicProcedure.query(() => updatesWhenIdle()),

		setWhenIdle: publicProcedure
			.input(z.object({ enabled: z.boolean() }))
			.mutation(({ input }) => {
				updateOdinConfig({ updateWhenIdle: input.enabled });
				return { ok: true };
			}),

		dismiss: publicProcedure.mutation(() => {
			dismissUpdate();
		}),
	});
};
