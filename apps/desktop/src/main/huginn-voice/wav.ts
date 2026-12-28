const RATE = 24_000;
const SILENT = 0.01;

/**
 * The model leaves 0.8 s of silence around each sentence, which made a pause
 * at every full stop: keep a breath of it.
 */
export function trimSilence(samples: Float32Array): Float32Array {
	const first = samples.findIndex((s) => Math.abs(s) > SILENT);
	if (first < 0) return samples;
	const last = samples.findLastIndex((s) => Math.abs(s) > SILENT);
	return samples.subarray(
		Math.max(0, first - RATE * 0.05),
		last + 1 + RATE * 0.2,
	);
}

/** Samples from -1 to 1 as a 16-bit mono WAV file. */
export function wavOf(samples: Float32Array): Buffer {
	const wav = Buffer.alloc(44 + samples.length * 2);
	wav.write("RIFF", 0);
	wav.writeUInt32LE(wav.length - 8, 4);
	wav.write("WAVEfmt ", 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(RATE, 24);
	wav.writeUInt32LE(RATE * 2, 28);
	wav.writeUInt16LE(2, 32);
	wav.writeUInt16LE(16, 34);
	wav.write("data", 36);
	wav.writeUInt32LE(samples.length * 2, 40);
	samples.forEach((sample, i) => {
		const clipped = Math.max(-1, Math.min(1, sample));
		wav.writeInt16LE(Math.round(clipped * 32_767), 44 + i * 2);
	});
	return wav;
}
