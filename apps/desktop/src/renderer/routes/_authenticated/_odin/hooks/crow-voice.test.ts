import { afterEach, describe, expect, mock, test } from "bun:test";
import {
	bestVoice,
	replySince,
	sentences,
	speak,
	spokenWords,
	stopSpeaking,
} from "./crow-voice";

describe("spokenWords", () => {
	test("reads a link as its text and drops code and emphasis marks", () => {
		expect(
			spokenWords(
				"Opened [PR #12](https://github.com/x/y/pull/12) - **merged** `lint` _fix_.",
			),
		).toBe("Opened PR #12 - merged lint fix.");
	});

	test("says nothing for a code block, and reads the prose around it", () => {
		expect(spokenWords("Run this:\n\n```sh\nbun test\n```\n\nThen push.")).toBe(
			"Run this:\nThen push.",
		);
	});

	test("takes headings, bullets, quotes and rules off the line starts", () => {
		expect(spokenWords("## Done\n- one\n* two\n> said\n---\n1. three")).toBe(
			"Done\none\ntwo\nsaid\n1. three",
		);
	});

	test("reads a table's cells in turn", () => {
		expect(spokenWords("| File | State |\n|---|---|\n| a.ts | ok |")).toBe(
			"File, State\na.ts, ok",
		);
	});

	test("leaves snake_case and a lone asterisk alone", () => {
		expect(spokenWords("set max_rate to 2 * 3")).toBe("set max_rate to 2 * 3");
	});
});

describe("replySince", () => {
	const at = (s: number) => new Date(s * 1000).toISOString();
	const old = { role: "assistant" as const, text: "Old.", at: at(10) };

	test("never the answer to the question before", () => {
		expect(replySince([old], 20_000)).toBeNull();
		expect(
			replySince([old, { role: "user", text: "And?", at: at(21) }], 20_000),
		).toBeNull();
	});

	test("the newest reply after the question", () => {
		const said = (text: string, s: number) => ({ ...old, text, at: at(s) });
		expect(
			replySince([old, said("Looking.", 22), said("Found it.", 30)], 20_000),
		).toBe("Found it.");
	});
});

describe("speak", () => {
	const said: { text?: string; onend?: () => void }[] = [];
	const install = (voices: unknown[]) =>
		Object.assign(globalThis, {
			speechSynthesis: {
				speak: (u: { text?: string; onend?: () => void }) => said.push(u),
				cancel: () => {},
				getVoices: () => voices,
			},
			SpeechSynthesisUtterance: class {
				constructor(public text: string) {}
			},
		});
	afterEach(() => {
		said.length = 0;
		Object.assign(globalThis, { speechSynthesis: undefined, Audio: undefined });
	});

	const noVoice = async () => null;
	const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

	test("without his voice the computer's says it all, and not on once cut", async () => {
		install([{ name: "Samantha", lang: "en-US" }]);
		const done = mock(() => {});
		await speak("One. Two.", done, noVoice);
		expect(said.map((u) => u.text)).toEqual(["One. Two."]);
		said[0]?.onend?.();
		expect(done).toHaveBeenCalledTimes(1);
		await speak("Three.", done, noVoice);
		stopSpeaking();
		said[1]?.onend?.();
		expect(done).toHaveBeenCalledTimes(1);
	});

	test("with no voice installed it moves straight on", async () => {
		install([]);
		const done = mock(() => {});
		await speak("One.", done, noVoice);
		expect(said).toHaveLength(0);
		expect(done).toHaveBeenCalledTimes(1);
	});

	test("his voice plays sentence by sentence; the computer's takes over where it fails", async () => {
		install([{ name: "Samantha", lang: "en-US" }]);
		const played: { src: string; onended?: () => void; paused?: boolean }[] =
			[];
		Object.assign(globalThis, {
			Audio: class {
				onended?: () => void;
				paused?: boolean;
				constructor(public src: string) {
					played.push(this);
				}
				play = async () => {};
				pause() {
					this.paused = true;
				}
			},
		});
		const done = mock(() => {});
		const say = async (text: string) => {
			if (text === "Three.") throw new Error("crashed");
			return text;
		};
		void speak("One. Two. Three. Four.", done, say);
		await settle();
		expect(played.map((a) => a.src)).toEqual(["data:audio/wav;base64,One."]);
		played[0]?.onended?.();
		await settle();
		played[1]?.onended?.();
		await settle();
		expect(said.map((u) => u.text)).toEqual(["Three. Four."]);
		expect(done).not.toHaveBeenCalled();
		said[0]?.onend?.();
		expect(done).toHaveBeenCalledTimes(1);

		void speak("Five. Six.", done, say);
		await settle();
		stopSpeaking();
		played[2]?.onended?.();
		await settle();
		expect(played[2]?.paused).toBe(true);
		expect(played).toHaveLength(3);
		expect(done).toHaveBeenCalledTimes(1);
	});
});

test("sentences: one at a time, a long one cut at a comma", () => {
	expect(sentences("It took 1.5 seconds. Done!\nNext?")).toEqual([
		"It took 1.5 seconds.",
		"Done!",
		"Next?",
	]);
	const long = `${"word ".repeat(40)}end, ${"more ".repeat(40)}`.trim();
	const parts = sentences(long);
	expect(parts).toHaveLength(2);
	expect(parts[0]?.endsWith("end,")).toBe(true);
	expect(parts.join(" ")).toBe(long);
});

describe("bestVoice", () => {
	const voice = (name: string, lang = "en-US") =>
		({ name, lang }) as SpeechSynthesisVoice;

	test("prefers Premium, then Enhanced, then US English, and skips joke and robotic voices", () => {
		const zarvox = voice("Zarvox");
		const eddy = voice("Eddy (English (US))");
		const daniel = voice("Daniel", "en-GB");
		const samantha = voice("Samantha");
		const zoe = voice("Zoe (Enhanced)");
		const ava = voice("Ava (Premium)");
		expect(bestVoice([zarvox, eddy, daniel, samantha, zoe, ava])).toBe(ava);
		expect(bestVoice([zarvox, eddy, daniel, samantha, zoe])).toBe(zoe);
		expect(bestVoice([zarvox, eddy, daniel, samantha])).toBe(samantha);
		expect(bestVoice([zarvox, eddy, voice("Thomas", "fr-FR")])).toBeNull();
	});
});
