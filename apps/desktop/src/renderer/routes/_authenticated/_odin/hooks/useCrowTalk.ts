import { toast } from "@odin/ui/sonner";
import { useCallback, useEffect, useRef, useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useTabsStore } from "renderer/stores/tabs/store";
import { useHoldToTalk } from "../board/voice";
import { replySince, speak, spokenWords, stopSpeaking } from "./crow-voice";

/** No new word for this long after you spoke: your turn is over. */
const PAUSE_MS = 2_000;
/** Nothing said for this long: the conversation ends, and the microphone with it. */
const SILENCE_MS = 30_000;
const POLL_MS = 500;
/** How long a finished turn's reply may take to reach the transcript. */
const REPLY_MS = 10_000;

export type TalkStage =
	| "off"
	| "starting"
	| "listening"
	| "thinking"
	| "speaking";

/**
 * A spoken conversation with the raven: he listens until you pause, answers,
 * says the answer, and listens again, until you end it. Claude Code's own
 * voice input takes your words down (useHoldToTalk) and crow-voice says his. He never listens while he speaks: he would hear himself.
 */
export function useCrowTalk({
	listenIn,
	onAsk,
}: {
	listenIn: () => Promise<string | null>;
	onAsk: (text: string) => Promise<boolean>;
}) {
	const utils = electronTrpc.useUtils();
	const [stage, setStage] = useState<TalkStage>("off");
	const [paneId, setPaneId] = useState("");
	const askedAt = useRef(0);
	// Each start and end makes a new run, so what an ended one still awaits is dropped.
	const run = useRef(0);

	const sayAloud = useCallback(
		(text: string, onDone: () => void) =>
			speak(text, onDone, (sentence) =>
				utils.client.voice.huginnSays.mutate({ text: sentence }),
			),
		[utils],
	);

	const end = useCallback(() => {
		run.current++;
		stopSpeaking();
		setStage("off");
	}, []);

	const voice = useHoldToTalk({
		paneId,
		onText: async (text) => {
			const mine = run.current;
			askedAt.current = Date.now();
			setStage("thinking");
			const sent = await onAsk(text).catch((error) => {
				toast.error(String(error));
				return false;
			});
			if (!sent && run.current === mine) end();
		},
		// The hold said why in a toast.
		onNothing: end,
	});
	const hold = useRef(voice);
	hold.current = voice;

	const start = async () => {
		const mine = ++run.current;
		setStage("starting");
		// The conversation just ended may still be letting go of the microphone.
		while (hold.current.holding())
			await new Promise((resolve) => setTimeout(resolve, 100));
		// Chromium loads the voices on the first ask, in time for the first answer.
		globalThis.speechSynthesis?.getVoices();
		void utils.client.voice.prepareHuginn
			.mutate()
			.then((voice) => {
				if (voice === "downloading")
					toast.info(
						"Getting the raven's voice (100 MB, once). Until it's here he uses your computer's.",
						{ id: "huginn-voice" },
					);
			})
			// He still speaks, with the computer's voice.
			.catch((error) => console.warn("[huginn-voice]", error));
		const id = await listenIn().catch((error) => {
			toast.error(String(error));
			return null;
		});
		if (run.current !== mine) return;
		if (!id) return end();
		setPaneId(id);
		setStage("listening");
	};

	useEffect(() => {
		if (stage !== "listening" || !paneId) return;
		hold.current.press(true);
		return () => hold.current.cancel();
	}, [stage, paneId]);

	const { heard, phase } = voice;
	useEffect(() => {
		if (stage !== "listening" || phase !== "listening") return;
		const timer = setTimeout(
			() => hold.current.release(),
			heard ? PAUSE_MS : SILENCE_MS,
		);
		return () => clearTimeout(timer);
	}, [stage, phase, heard]);

	useEffect(() => {
		if (stage !== "thinking") return;
		let last: string | null = null;
		let doneAt = 0;
		let reading = false;
		let over = false;
		const say = (text: string) => {
			setStage("speaking");
			void sayAloud(spokenWords(text), () => setStage("listening"));
		};
		const look = async () => {
			const pane = useTabsStore.getState().panes[paneId];
			// New chat, or its Claude ended: nobody left to answer.
			if (!pane) return end();
			if (pane.status === "working") {
				doneAt = 0;
				return;
			}
			if (pane.status === "permission" || pane.status === "failed") {
				end();
				void sayAloud("I need you to look at the screen.", () => {});
				return;
			}
			doneAt ||= Date.now();
			const read = await utils.client.terminal.readClaudeTranscript
				.query({ sessionId: pane.claudeSessionId ?? "" })
				.catch(() => null);
			if (over) return;
			const reply = replySince(read?.messages ?? [], askedAt.current);
			// Read twice the same: his last words are in, not only the ones before a tool ran.
			if (reply && reply === last) return say(reply);
			last = reply;
			if (!reply && Date.now() - doneAt > REPLY_MS) {
				end();
				toast.error("The raven finished without an answer to read out");
			}
		};
		const timer = setInterval(() => {
			if (reading) return;
			reading = true;
			void look().finally(() => {
				reading = false;
			});
		}, POLL_MS);
		return () => {
			over = true;
			clearInterval(timer);
		};
	}, [stage, paneId, utils, end, sayAloud]);

	// Closing his panel ends it: no microphone stays on out of sight.
	useEffect(() => end, [end]);

	return {
		stage,
		heard,
		start,
		end,
		/** Cut his answer short and talk. */
		interrupt: () => {
			stopSpeaking();
			setStage("listening");
		},
	};
}
