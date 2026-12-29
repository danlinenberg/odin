import { toast } from "@odin/ui/sonner";
import { useCallback, useEffect, useRef, useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useTabsStore } from "renderer/stores/tabs/store";
import { interruptClaude } from "shared/interrupt-claude";
import { useHoldToTalk } from "../board/voice";
import { hearSpeech, hearTurn, turnOver } from "./crow-ear";
import {
	repliesSince,
	spokenWords,
	startSpeaking,
	stopSpeaking,
} from "./crow-voice";

const POLL_MS = 250;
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
 * voice input takes your words down (useHoldToTalk) and crow-voice says his, as he writes it. Talk over him and he stops and listens.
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

	const say = useCallback(
		(sentence: string) =>
			utils.client.voice.huginnSays.mutate({ text: sentence }),
		[utils],
	);
	const [ownVoice, setOwnVoice] = useState(false);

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
	const yourTurn = stage === "listening" && phase === "listening";
	const talkedAt = useRef<number | null>(null);
	useEffect(() => {
		if (!yourTurn) return;
		talkedAt.current = null;
		return hearTurn(() => {
			talkedAt.current = Date.now();
		});
	}, [yourTurn]);
	useEffect(() => {
		if (!yourTurn) return;
		const since = Date.now();
		const timer = setInterval(() => {
			const now = Date.now();
			const quietMs = talkedAt.current && now - talkedAt.current;
			if (turnOver(heard, quietMs, now - since)) hold.current.release();
		}, 100);
		return () => clearInterval(timer);
	}, [yourTurn, heard]);

	const answering = stage === "thinking" || stage === "speaking";
	useEffect(() => {
		if (!answering) return;
		let said = 0;
		let doneAt = 0;
		let reading = false;
		let over = false;
		const speaker = startSpeaking({
			say,
			onTalking: (talking, own) => {
				setOwnVoice(own);
				setStage(talking ? "speaking" : "thinking");
			},
			onDone: () => setStage("listening"),
		});
		const look = async () => {
			const pane = useTabsStore.getState().panes[paneId];
			// New chat, or its Claude ended: nobody left to answer.
			if (!pane) return end();
			if (pane.status === "permission" || pane.status === "failed") {
				end();
				startSpeaking({ say }).add("I need you to look at the screen.");
				return;
			}
			const working = pane.status === "working";
			if (working) doneAt = 0;
			else doneAt ||= Date.now();
			const read = await utils.client.terminal.readClaudeTranscript
				.query({ sessionId: pane.claudeSessionId ?? "" })
				.catch(() => null);
			if (over) return;
			const replies = repliesSince(read?.messages ?? [], askedAt.current);
			const fresh = replies.slice(said);
			said = Math.max(said, replies.length);
			for (const reply of fresh) speaker.add(spokenWords(reply));
			if (working || fresh.length) return;
			// Nothing new after his turn ended: that was all of it.
			if (said) speaker.finish();
			else if (Date.now() - doneAt > REPLY_MS) {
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
	}, [answering, paneId, utils, end, say]);

	/** Cut his answer short, and the work behind it, and listen. */
	const interrupt = useCallback(async () => {
		const mine = run.current;
		stopSpeaking();
		if (useTabsStore.getState().panes[paneId]?.status === "working") {
			setStage("starting");
			const { write, readScreen } = utils.client.terminal;
			await interruptClaude(write.mutate, readScreen.query, paneId).catch(
				(error) => console.warn("[huginn-voice] can't stop his turn:", error),
			);
			// Claude fires no Stop hook on an interrupt.
			useTabsStore.getState().setPaneStatus(paneId, "idle");
			if (run.current !== mine) return;
		}
		setStage("listening");
	}, [paneId, utils]);

	// Only over his own voice: the computer's plays outside the echo
	// canceller's reach, and he would stop at the sound of himself.
	const speaking = stage === "speaking" && ownVoice;
	useEffect(() => {
		if (speaking) return hearSpeech(() => void interrupt());
	}, [speaking, interrupt]);

	// Closing his panel ends it: no microphone stays on out of sight.
	useEffect(() => end, [end]);

	return {
		stage,
		heard,
		start,
		end,
		interrupt,
	};
}
