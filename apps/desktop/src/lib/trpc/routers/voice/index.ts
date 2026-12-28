import { readFile } from "node:fs/promises";
import {
	slackDraftCalls,
	transcriptOf,
} from "main/lib/claude-sessions/claude-sessions";
import { huginnSays, prepareHuginnVoice } from "main/lib/huginn-voice";
import {
	addVoiceNote,
	correctionsFromDrafts,
	learnFromDrafts,
	readVoice,
	setVoiceEnabled,
	setVoiceNotes,
	trainingState,
	trainVoice,
	voicePath,
	withoutPlace,
} from "main/lib/voice-profile";
import { messageLanguages } from "shared/message-languages";
import { z } from "zod";
import { publicProcedure, router } from "../..";
import { slackMySentAfter, slackMySentMessages } from "../slack";

/** Settings > Sessions > Your voice: what Odin learned about how I write. */
export const createVoiceRouter = () =>
	router({
		/** Talk with the raven was pressed: his voice loads, or downloads. */
		prepareHuginn: publicProcedure.mutation(() => prepareHuginnVoice()),
		/** One sentence in the raven's voice, a base64 WAV; null when he can't. */
		huginnSays: publicProcedure
			.input(z.object({ text: z.string().max(1000) }))
			.mutation(({ input }) => huginnSays(input.text)),
		get: publicProcedure.query(async () => {
			const store = await readVoice();
			return {
				enabled: store.enabled,
				guide: store.guide,
				notes: store.notes,
				samples: store.samples.length,
				updatedAt: store.updatedAt,
				trainedAt: store.trainedAt,
				path: voicePath(),
				...trainingState(),
			};
		}),
		/**
		 * The languages I write in, from my Slack messages, for the language
		 * buttons under a draft. Just English until Your voice has messages.
		 */
		languages: publicProcedure.query(async () =>
			messageLanguages((await readVoice()).samples.map(withoutPlace)),
		),
		setEnabled: publicProcedure
			.input(z.object({ enabled: z.boolean() }))
			.mutation(({ input }) => setVoiceEnabled(input.enabled)),
		setNotes: publicProcedure
			.input(z.object({ notes: z.array(z.string()) }))
			.mutation(({ input }) => setVoiceNotes(input.notes)),
		/** One correction from a draft in chat ("shorter", "no PR links"). */
		addNote: publicProcedure
			.input(z.object({ note: z.string() }))
			.mutation(({ input }) => addVoiceNote(input.note)),
		/**
		 * "Rewrite it" under a draft: what I would have written instead. Learned
		 * like a draft I rewrote before sending, and waits for it: answers with
		 * the corrections it saved (none when it found no style change), null
		 * while Your voice is off. A failed model call is an error, not silence.
		 */
		learnFromRewrite: publicProcedure
			.input(z.object({ draft: z.string(), rewrite: z.string() }))
			.mutation(async ({ input }) => {
				if (!(await readVoice()).enabled) return null;
				return correctionsFromDrafts([
					{ draft: input.draft, sent: [input.rewrite.trim()] },
				]);
			}),
		/** Starts training and answers at once; `get` says when it's done. */
		train: publicProcedure.mutation(() => {
			void trainVoice(() => slackMySentMessages());
		}),
		/**
		 * A session closed: learn from how I rewrote its Slack drafts before
		 * sending them. Answers at once; does nothing while Your voice is off.
		 */
		learnFromSession: publicProcedure
			.input(z.object({ sessionId: z.string() }))
			.mutation(async ({ input }) => {
				if (!(await readVoice()).enabled) return;
				const file = await transcriptOf(input.sessionId);
				if (!file) return;
				// The last draft per conversation: an earlier one was rewritten, not sent.
				const byPlace = new Map(
					slackDraftCalls(await readFile(file.path, "utf-8"))
						.filter((draft) => Number.isFinite(draft.at) && draft.text)
						.map((draft) => [`${draft.channel}:${draft.thread}`, draft]),
				);
				const drafts = [...byPlace.values()];
				if (drafts.length === 0) return;
				void Promise.all(
					drafts.map(async ({ channel, thread, at, text }) => ({
						draft: text,
						// The first few: later ones in a DM are about something else.
						sent: (await slackMySentAfter(channel, thread, at)).slice(0, 3),
					})),
				).then((pairs) => learnFromDrafts(pairs));
			}),
	});
