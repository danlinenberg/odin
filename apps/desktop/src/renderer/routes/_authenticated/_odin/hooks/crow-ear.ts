/**
 * Hears you talk over Huginn, so he stops and listens. The microphone runs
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

/** Fed the microphone's level every 50 ms; true once somebody is talking. */
export function speechDetector(): (level: number) => boolean {
	let room = MIN_LEVEL / OVER_ROOM;
	const recent: boolean[] = [];
	return (level) => {
		const loud = level > Math.max(MIN_LEVEL, room * OVER_ROOM);
		// The room's own noise, followed slowly, and not while someone talks.
		if (!loud) room += (level - room) * 0.1;
		recent.push(loud);
		if (recent.length > WINDOW) recent.shift();
		return recent.filter(Boolean).length >= LOUD;
	};
}

/**
 * Calls `onSpeech` once when you start talking. Returns how to stop, which
 * lets go of the microphone. Without a microphone it never calls.
 */
export function hearSpeech(onSpeech: () => void): () => void {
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
		const isSpeech = speechDetector();
		const from = Date.now() + DEAF_MS;
		timer = setInterval(() => {
			if (Date.now() < from) return;
			analyser.getFloatTimeDomainData(samples);
			const power = samples.reduce((sum, s) => sum + s * s, 0);
			if (!isSpeech(Math.sqrt(power / samples.length))) return;
			stop();
			onSpeech();
		}, EVERY_MS);
	})().catch((error) =>
		// The Interrupt button still works.
		console.warn("[huginn-voice] can't hear you over him:", error),
	);
	return stop;
}
