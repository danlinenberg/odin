const RATE = 24_000;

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
