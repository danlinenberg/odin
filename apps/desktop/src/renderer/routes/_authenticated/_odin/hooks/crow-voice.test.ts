import { afterEach, describe, expect, mock, test } from "bun:test";
import {
	bestVoice,
	replySince,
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
	const said: { onend?: () => void }[] = [];
	const install = (voices: unknown[]) =>
		Object.assign(globalThis, {
			speechSynthesis: {
				speak: (u: { onend?: () => void }) => said.push(u),
				cancel: () => {},
				getVoices: () => voices,
			},
			SpeechSynthesisUtterance: class {},
		});
	afterEach(() => {
		said.length = 0;
		Object.assign(globalThis, { speechSynthesis: undefined });
	});

	test("says when it ended, but not once it was cut", () => {
		install([{ name: "Samantha", lang: "en-US" }]);
		const done = mock(() => {});
		speak("One.", done);
		said[0]?.onend?.();
		expect(done).toHaveBeenCalledTimes(1);
		speak("Two.", done);
		stopSpeaking();
		said[1]?.onend?.();
		expect(done).toHaveBeenCalledTimes(1);
	});

	test("with no voice installed it moves straight on", () => {
		install([]);
		const done = mock(() => {});
		speak("One.", done);
		expect(said).toHaveLength(0);
		expect(done).toHaveBeenCalledTimes(1);
	});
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
