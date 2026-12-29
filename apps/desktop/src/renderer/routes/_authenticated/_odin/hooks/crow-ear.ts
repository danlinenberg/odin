/**
 * Hears whether you are talking: over Huginn, so he stops and listens, and
 * while he listens, so he waits until you are done. The microphone runs
 * through the browser's echo canceller, which takes his own voice out of it.
 */

const EVERY_MS = 50;
/** The canceller settles on his voice first. */
const DEAF_MS = 500;
/** This many loud reads of the last WINDOW are speech, not a click or a cough. */
const LOUD = 6;
const WINDOW = 8;
/** Never speech below this, however quiet the room. */
const MIN_LEVEL = 0.02;
const OVER_ROOM = 4;
/** Easier to hear while it is your turn: missing a quiet word cuts you off. */
const YOUR_TURN = { minLevel: 0.01, loudReads: 3 };

/** You stopped talking for this long: your turn is over. */
const PAUSE_MS = 2_000;
/** The same, when your words so far end a sentence. */
const SENTENCE_PAUSE_MS = 1_500;
/** No new word for this long, when the microphone can't tell if you talk. */
const UNHEARD_PAUSE_MS = 3_000;
/** No new word for this long: what the microphone hears is noise, not you. */
const NOISE_MS = 8_000;
/** Nothing said for this long: the conversation ends, and the microphone with it. */
const SILENCE_MS = 30_000;

/**
 * Whether you are done talking. Claude's words can stand still for seconds
 * while you talk on, so they alone don't tell: `quietMs` is how long ago the
 * microphone last heard you, null when it hasn't this turn, and `stillMs` how
 * long ago the last new word came.
 */
export function turnOver(
	heard: string,
	quietMs: number | null,
	stillMs: number,
): boolean {
	if (!heard) return stillMs >= SILENCE_MS;
	if (quietMs === null) return stillMs >= UNHEARD_PAUSE_MS;
	const pause = /[.!?]$/.test(heard) ? SENTENCE_PAUSE_MS : PAUSE_MS;
	return stillMs >= NOISE_MS || Math.min(quietMs, stillMs) >= pause;
}

/** Fed the microphone's level every 50 ms; true once somebody is talking. */
export function speechDetector({
	minLevel = MIN_LEVEL,
	loudReads = LOUD,
} = {}): (level: number) => boolean {
	let room = minLevel / OVER_ROOM;
	const recent: boolean[] = [];
	return (level) => {
		const loud = level > Math.max(minLevel, room * OVER_ROOM);
		// The room's own noise, followed slowly, and not while someone talks.
		if (!loud) room += (level - room) * 0.1;
		recent.push(loud);
		if (recent.length > WINDOW) recent.shift();
		return recent.filter(Boolean).length >= loudReads;
	};
}

/**
 * Calls `onLevel` with the microphone's level every 50 ms. Returns how to
 * stop, which lets go of the microphone. Without a microphone it never calls.
 */
function readLevel(onLevel: (level: number) => void): () => void {
	let stopped = false;
	let release = () => {};
	const stop = () => {
		stopped = true;
		release();
	};
	void (async () => {
		const stream = await navigator.mediaDevices.getUserMedia({
			audio: { echoCancellation: true, noiseSuppression: true },
		});
		const audio = new AudioContext();
		let timer: ReturnType<typeof setInterval> | undefined;
		release = () => {
			clearInterval(timer);
			for (const track of stream.getTracks()) track.stop();
			void audio.close();
			release = () => {};
		};
		if (stopped) return release();
		const analyser = audio.createAnalyser();
		analyser.fftSize = 2048;
		audio.createMediaStreamSource(stream).connect(analyser);
		const samples = new Float32Array(analyser.fftSize);
		timer = setInterval(() => {
			analyser.getFloatTimeDomainData(samples);
			const power = samples.reduce((sum, s) => sum + s * s, 0);
			onLevel(Math.sqrt(power / samples.length));
		}, EVERY_MS);
	})().catch((error) =>
		// The Interrupt button still works, and a pause in the words ends a turn.
		console.warn("[huginn-voice] can't hear if you talk:", error),
	);
	return stop;
}

/** Calls `onSpeech` once when you start talking over him. Returns how to stop. */
export function hearSpeech(onSpeech: () => void): () => void {
	const isSpeech = speechDetector();
	let reads = 0;
	const stop = readLevel((level) => {
		if (++reads * EVERY_MS <= DEAF_MS || !isSpeech(level)) return;
		stop();
		onSpeech();
	});
	return stop;
}

/** Calls `onTalking` again and again while you talk. Returns how to stop. */
export function hearTurn(onTalking: () => void): () => void {
	const isSpeech = speechDetector(YOUR_TURN);
	return readLevel((level) => {
		if (isSpeech(level)) onTalking();
	});
}
