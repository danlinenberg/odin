/**
 * Huginn's voice: what he says of a reply, and saying it, sentence by sentence,
 * in his own voice (main/lib/huginn-voice). Until that is downloaded, or when it
 * fails, the computer's own speech synthesis says the rest.
 */

/**
 * Markdown as words to say: code blocks dropped (they are for the eye), inline
 * code and emphasis marks gone, a link read as its text, headings, bullets and
 * quote marks off the line starts, a table's cells read in turn.
 */
export function spokenWords(markdown: string): string {
	return (
		markdown
			.replace(/```[\s\S]*?(?:```|$)/g, " ")
			.replace(/`([^`\n]*)`/g, "$1")
			.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
			.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
			.replace(/<\/?[a-z][^<>\n]*>/gi, " ")
			.replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
			.replace(/^[ \t]*[-*+][ \t]+/gm, "")
			.replace(/^[ \t]*>[ \t]?/gm, "")
			.replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, "")
			.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
			.replace(/(^|[^\w*])[*_](?=\S)([^*_\n]*?\S)[*_](?![\w*])/g, "$1$2")
			.replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1")
			// A table: its separator row says nothing, its pipes become pauses.
			.replace(
				/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gm,
				"",
			)
			.replace(/[ \t]*\|[ \t]*/g, ", ")
			.replace(/[ \t]+/g, " ")
			.replace(/^[ ,]+|[ ,]+$/gm, "")
			.replace(/\n{2,}/g, "\n")
			.trim()
	);
}

type Message = { role: "user" | "assistant"; text: string; at: string | null };

/**
 * What he has written since a question asked at `since`, oldest first. A
 * message is whole once it is in the transcript, so more only ever follow.
 * One that is only links (a PR he opened) has nothing to say.
 */
export function repliesSince(messages: Message[], since: number): string[] {
	return messages
		.filter(
			({ role, text, at }) =>
				role === "assistant" &&
				at &&
				Date.parse(at) >= since &&
				text.replace(/https?:\/\/\S+/g, "").trim(),
		)
		.map(({ text }) => text);
}

/** Added to the hidden note of a question asked out loud. */
export const SPOKEN_NOTE =
	"I asked this out loud and your reply is read to me. This replaces how your replies usually look: start with the answer, in one to three short sentences, the way you would say it, with no lists, headings, code or bare URLs. Still name each session as its link: only the title is read. Each thing you write is read out as you write it: if you have to look something up, first say so in a few words, then write nothing more until you have the answer. My words are a transcript, so a word can be misheard: go by what makes sense.";

// macOS's joke voices and its old robotic ones (MacinTalk, Eloquence).
const POOR_VOICES =
	/^(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|kathy|ralph|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;

/**
 * The best English voice installed: a Premium download, then an Enhanced one,
 * then any natural voice, US English first. Null leaves the system default.
 */
export function bestVoice(
	voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
	const score = (v: SpeechSynthesisVoice) =>
		(/\(premium\)/i.test(v.name) ? 4 : /\(enhanced\)/i.test(v.name) ? 2 : 0) +
		(v.lang.replace("_", "-").toLowerCase() === "en-us" ? 1 : 0);
	let best: SpeechSynthesisVoice | null = null;
	for (const v of voices) {
		if (!/^en/i.test(v.lang) || POOR_VOICES.test(v.name)) continue;
		if (!best || score(v) > score(best)) best = v;
	}
	return best;
}

/** The most letters handed to his voice at once: it takes about 500 sounds. */
const MAX_SENTENCE = 250;

/** The text one sentence at a time, a long one cut at a comma or a space. */
export function sentences(text: string): string[] {
	const parts: string[] = [];
	for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
		let rest = sentence.trim();
		while (rest.length > MAX_SENTENCE) {
			const head = rest.slice(0, MAX_SENTENCE);
			const at = head.lastIndexOf(", ") + 1 || head.lastIndexOf(" ");
			const cut = at > 0 ? at : MAX_SENTENCE;
			parts.push(rest.slice(0, cut));
			rest = rest.slice(cut).trim();
		}
		if (rest) parts.push(rest);
	}
	return parts;
}

// Held so its end is ours to hear: Chromium lets go of an utterance nobody
// references mid-sentence, and its onend never fires.
let current: SpeechSynthesisUtterance | HTMLAudioElement | null = null;
// Each speak and stop makes a new turn, so what a cut one still awaits is dropped.
let turn = 0;

/** Play a WAV file; false when it can't be played. Never answers once cut. */
function play(wav: string): Promise<boolean> {
	return new Promise((resolve) => {
		const audio = new Audio(`data:audio/wav;base64,${wav}`);
		const mine = turn;
		const over = (played: boolean) => {
			if (turn === mine) resolve(played);
		};
		audio.onended = () => over(true);
		audio.onerror = () => over(false);
		current = audio;
		audio.play().catch(() => over(false));
	});
}

/** The computer's own voice. Never answers once cut. */
function playBuiltIn(text: string): Promise<void> {
	return new Promise((resolve) => {
		const voices = globalThis.speechSynthesis?.getVoices() ?? [];
		// No voice installed: nothing would play, and no end would come.
		if (voices.length === 0) return resolve();
		const utterance = new SpeechSynthesisUtterance(text);
		utterance.voice = bestVoice(voices);
		const over = () => {
			if (current === utterance) resolve();
		};
		utterance.onend = over;
		utterance.onerror = over;
		current = utterance;
		speechSynthesis.speak(utterance);
	});
}

/** A first sentence longer than this is begun at its first comma. */
const LONG_START = 60;

/** A long sentence as its first clause and the rest: the shorter is made sooner. */
export function quickStart(sentence: string): string[] {
	const cut = sentence.indexOf(", ", 15) + 1;
	return sentence.length > LONG_START && cut
		? [sentence.slice(0, cut), sentence.slice(cut + 1)]
		: [sentence];
}

/**
 * Says an answer while it is still being written, in place of whatever was
 * being said: `add` more of it, and `finish` when there is no more. `say` makes
 * one sentence a WAV file in his voice, null when it can't. `onTalking` hears
 * him start and fall silent, and whether it is his own voice; `onDone` that he
 * said it all. Neither is called once cut.
 */
export function startSpeaking({
	say,
	onTalking,
	onDone,
}: {
	say: (sentence: string) => Promise<string | null>;
	onTalking?: (talking: boolean, ownVoice: boolean) => void;
	onDone?: () => void;
}): { add: (text: string) => void; finish: () => void } {
	stopSpeaking();
	const mine = turn;
	const parts: string[] = [];
	const made: (Promise<string | null> | undefined)[] = [];
	let at = 0;
	let busy = false;
	let finished = false;
	const make = (i: number) => {
		const part = parts[i];
		if (part) made[i] ??= say(part).catch(() => null);
		return made[i];
	};
	const run = async () => {
		if (busy || turn !== mine) return;
		busy = true;
		while (at < parts.length) {
			const wav = await make(at);
			if (turn !== mine) return;
			onTalking?.(true, !!wav);
			// Made while this one plays, so he goes on without a gap.
			if (wav) void make(at + 1);
			const played = wav ? await play(wav) : false;
			if (turn !== mine) return;
			if (played) {
				at++;
				continue;
			}
			const rest = parts.slice(at).join(" ");
			at = parts.length;
			if (wav) onTalking?.(true, false);
			await playBuiltIn(rest);
			if (turn !== mine) return;
		}
		busy = false;
		if (finished) onDone?.();
		else onTalking?.(false, false);
	};
	return {
		add: (text) => {
			if (turn !== mine) return;
			const [first, ...rest] = sentences(text);
			if (!first) return;
			parts.push(...(busy ? [first] : quickStart(first)), ...rest);
			// The next to be said, when he is still on the one before it.
			if (busy) void make(at + 1);
			else void run();
		},
		finish: () => {
			if (finished || turn !== mine) return;
			finished = true;
			if (!busy) onDone?.();
		},
	};
}

export function stopSpeaking(): void {
	turn++;
	if (current && "pause" in current) current.pause();
	current = null;
	globalThis.speechSynthesis?.cancel();
}
