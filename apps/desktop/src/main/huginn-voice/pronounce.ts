/**
 * English as the sounds Huginn's voice model reads (Kokoro's phonemes, British).
 * The words come from Kokoro's own dictionaries; what they lack is built from
 * the words inside it, or sounded out from its letters.
 */

type Entry = string | null | { DEFAULT?: string | null };
export type Dictionary = Record<string, Entry>;

/** Names and jargon the dictionaries lack, that sounding out gets wrong. */
const NAMES: Record<string, string> = {
	a: "ɐ",
	async: "ˈAsɪŋk",
	config: "kˈɒnfɪɡ",
	huginn: "hˈuːɡɪn",
	jira: "ʤˈɪəɹə",
	json: "ʤˈAsᵊn",
	kubernetes: "kˌuːbənˈɛtiːz",
	nginx: "ˌɛnʤɪnˈɛks",
	postgres: "pˈQstɡɹɛs",
	redis: "ɹˈɛdɪs",
	regex: "ɹˈɛʤɛks",
	sql: "sˈiːkwᵊl",
	vite: "vˈiːt",
};

/** Said letter by letter in capitals, though the dictionaries hold a word. */
const SPELLED = new Set(
	"AI EU ETA ID IDE IP IT MR OS PC QA TV UK US".split(" "),
);

const ONES =
	"zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
		" ",
	);
const TENS =
	"zero ten twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const SCALES: [number, string][] = [
	[1e9, "billion"],
	[1e6, "million"],
	[1e3, "thousand"],
];
const ORDINALS: Record<string, string> = {
	one: "first",
	two: "second",
	three: "third",
	five: "fifth",
	eight: "eighth",
	nine: "ninth",
	twelve: "twelfth",
};

function numberWords(n: number): string {
	if (n < 20) return ONES[n] ?? "";
	if (n < 100)
		return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
	if (n < 1000)
		return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${numberWords(n % 100)}` : ""}`;
	for (const [size, name] of SCALES) {
		if (n < size) continue;
		const rest = n % size;
		const joint = rest < 100 ? " and " : " ";
		return `${numberWords(Math.floor(n / size))} ${name}${rest ? joint + numberWords(rest) : ""}`;
	}
	return "";
}

const digitWords = (digits: string) =>
	[...digits].map((d) => ONES[Number(d)]).join(" ");

/** A run of digits: a number, or its digits when it is an id or starts with 0. */
const digitsAsWords = (digits: string) =>
	digits.length > 12 || /^0\d/.test(digits)
		? digitWords(digits)
		: numberWords(Number(digits));

function ordinalWords(digits: string): string {
	const words = digitsAsWords(digits).split(" ");
	const last = words.pop() ?? "";
	const end = ORDINALS[last] ?? `${last.replace(/y$/, "ie")}th`;
	return [...words, end].join(" ");
}

/** Numbers, units, symbols and paths as the words a person says for them. */
export function sayable(text: string): string {
	return (
		text
			.replace(/[\u2018\u2019]/g, "'")
			.replace(/\be\.g\./gi, "for example")
			.replace(/\bi\.e\./gi, "that is")
			.replace(/\bvs\b\.?/gi, "versus")
			.replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
			.replace(
				/\$(\d+(?:\.\d+)?)(k?)\b/gi,
				(_, n, k) => `${n}${k ? " thousand" : ""} dollars`,
			)
			.replace(/#(?=\d)/g, "number ")
			.replace(/(\d)%/g, "$1 percent")
			.replace(/(\d)ms\b/g, "$1 milliseconds")
			.replace(/\b(\d{1,3}(?:\.\d+)?)s\b/g, "$1 seconds")
			.replace(/(\d)k\b/gi, "$1 thousand")
			.replace(/(^|\s)-(?=\d)/g, "$1minus ")
			// A range, not a date.
			.replace(/(?<![\d-])(\d+)[-\u2013](\d+)(?![\d-])/g, "$1 to $2")
			.replace(/\b(\d+)(?:st|nd|rd|th)\b/gi, (_, n) => ordinalWords(n))
			.replace(
				/\d+(?:\.\d+)+/g,
				(n) =>
					` ${n
						.split(".")
						.map((part, i, all) =>
							i > 0 && all.length === 2
								? digitWords(part)
								: digitsAsWords(part),
						)
						.join(" point ")} `,
			)
			.replace(/(\d):(?=\d)/g, "$1 ")
			.replace(/\d+/g, (n) => ` ${digitsAsWords(n)} `)
			.replace(/\s*(?:->|\u2192)\s*/g, " to ")
			.replace(/&/g, " and ")
			.replace(/\+/g, " plus ")
			.replace(/=/g, " equals ")
			.replace(/([A-Za-z])\.(?=[A-Za-z])/g, "$1 dot ")
			// camelCase, and OAuth, but not the s of PRs.
			.replace(/([a-z])(?=[A-Z])/g, "$1 ")
			.replace(/([A-Z])(?=[A-Z][a-z]{2})/g, "$1 ")
			.replace(/\s+[-\u2013\u2014]+\s+|\u2014|[()[\]]/g, ", ")
			.replace(/\u2026|\.{2,}/g, ".")
			.replace(/[ \t]+/g, " ")
			.trim()
	);
}

const plural = (sounds: string) =>
	/[szʃʒʧʤ]$/.test(sounds)
		? `${sounds}ɪz`
		: `${sounds}${/[ptkfθ]$/.test(sounds) ? "s" : "z"}`;
const past = (sounds: string) =>
	/[td]$/.test(sounds)
		? `${sounds}ɪd`
		: `${sounds}${/[pkfθsʃʧ]$/.test(sounds) ? "t" : "d"}`;
const ENDINGS: [string, (sounds: string) => string][] = [
	["'s", plural],
	["s", plural],
	["ed", past],
	["ing", (sounds) => `${sounds}ɪŋ`],
];

const V = "(?![aeiouy])";
/** Letters to sounds, tried in order at each place of a word nobody lists. */
const LETTERS: [RegExp, string][] = (
	[
		["tion$", "ʃᵊn"],
		["sion$", "ʒᵊn"],
		["[ao]ugh", "ɔː"],
		["eigh", "A"],
		["igh", "I"],
		["tch|ch", "ʧ"],
		["sh", "ʃ"],
		["ph", "f"],
		["th", "θ"],
		["wh", "w"],
		["ck", "k"],
		["qu", "kw"],
		["^kn", "n"],
		["^wr", "ɹ"],
		["ng$", "ŋ"],
		["ee|ea|ie", "iː"],
		["oo", "uː"],
		["ou|ow", "W"],
		["oi|oy", "Y"],
		["ai|ay|ei|ey", "A"],
		["au|aw", "ɔː"],
		[`ar${V}`, "ɑː"],
		["er$", "ə"],
		[`or${V}`, "ɔː"],
		[`(?:er|ir|ur)${V}`, "ɜː"],
		["a(?=[^aeiouy]e$)", "A"],
		["i(?=[^aeiouy]e$)", "I"],
		["o(?=[^aeiouy]e$)", "Q"],
		["u(?=[^aeiouy]e$)", "uː"],
		["(?<=..)e$", ""],
		["a$", "ə"],
		["[iy]$", "i"],
		["o$", "Q"],
		["u$", "uː"],
		["^y|y(?=[aeiou])", "j"],
		["c(?=[eiy])", "s"],
		["([bcdfgklmnprstvz])(?=\\1)", ""],
		["x", "ks"],
		["a", "a"],
		["e", "ɛ"],
		["[iy]", "ɪ"],
		["o", "ɒ"],
		["u", "ʌ"],
		["[cq]", "k"],
		["g", "ɡ"],
		["j", "ʤ"],
		["r", "ɹ"],
		["[bdfhklmnpstvwz]", "$&"],
	] satisfies [string, string][]
).map(([letters, sound]) => [new RegExp(letters, "y"), sound]);

const VOWEL = /[AIOQWYaeiouæɑɒɐəɛɜɪʊʌɔ]/;

function soundOut(word: string): string {
	let sounds = "";
	for (let i = 0; i < word.length; ) {
		let step = 1;
		for (const [letters, sound] of LETTERS) {
			letters.lastIndex = i;
			const hit = letters.exec(word)?.[0];
			if (!hit) continue;
			sounds += sound === "$&" ? hit : sound;
			step = hit.length;
			break;
		}
		i += step;
	}
	return sounds.replace(VOWEL, "ˈ$&");
}

/** Says English text in the model's phonemes; "" when it holds no English word. */
export function pronouncer(...dictionaries: Dictionary[]) {
	const listed = (word: string): string | null => {
		for (const dictionary of dictionaries) {
			if (!Object.hasOwn(dictionary, word)) continue;
			const entry = dictionary[word];
			const sounds = typeof entry === "string" ? entry : entry?.DEFAULT;
			if (sounds) return sounds;
		}
		return null;
	};

	const spell = (word: string) =>
		[...word.toUpperCase()]
			.map((letter) => listed(letter) ?? "")
			.filter(Boolean)
			.join(" ");

	const known = (word: string): string | null => {
		const whole =
			(Object.hasOwn(NAMES, word) ? NAMES[word] : null) ??
			listed(word) ??
			listed(word.charAt(0).toUpperCase() + word.slice(1));
		if (whole) return whole;
		for (const [ending, add] of ENDINGS) {
			if (!word.endsWith(ending)) continue;
			const stem = word.slice(0, -ending.length);
			if (stem.length < 3) continue;
			const sounds =
				known(stem) ??
				(ending === "ed" || ending === "ing"
					? (listed(`${stem}e`) ??
						(stem.at(-1) === stem.at(-2) ? listed(stem.slice(0, -1)) : null))
					: null) ??
				// retries, copied
				(stem.endsWith("ie") ? listed(`${stem.slice(0, -2)}y`) : null) ??
				(ending === "ed" && stem.endsWith("i")
					? listed(`${stem.slice(0, -1)}y`)
					: null);
			if (sounds) return add(sounds);
		}
		// webhook, worktree: two words, the second said lighter.
		for (let cut = word.length - 3; cut >= 3; cut--) {
			const first = listed(word.slice(0, cut));
			const second = first && listed(word.slice(cut));
			if (second) return first + second.replaceAll("ˈ", "ˌ");
		}
		return null;
	};

	const say = (word: string): string => {
		const lower = word.toLowerCase();
		const capitals = /^([A-Z]{2,5})('?s)?$/.exec(word);
		if (capitals?.[1]) {
			const [, letters, s] = capitals;
			if (
				SPELLED.has(letters) ||
				!(
					Object.hasOwn(NAMES, letters.toLowerCase()) ||
					listed(letters.toLowerCase())
				)
			)
				return s ? plural(spell(letters)) : spell(letters);
		}
		return (
			known(lower) ??
			(/[aeiouy]/.test(lower) && word.length > 1
				? soundOut(lower.replaceAll("'", ""))
				: spell(lower))
		);
	};

	return (text: string): string => {
		const parts = sayable(text).match(/[A-Za-z]+(?:'[A-Za-z]+)*|[.,!?;:]/g);
		if (!parts?.some((part) => /[A-Za-z]/.test(part))) return "";
		const sounds = parts.map((part) =>
			/[A-Za-z]/.test(part) ? say(part) : part,
		);
		return sounds
			.map((sound, i) => {
				const word = parts[i]?.toLowerCase();
				if (word !== "the" && word !== "to") return sound;
				const beforeVowel = VOWEL.test(
					sounds[i + 1]?.replace(/^[ˈˌ]/, "").charAt(0) ?? "",
				);
				if (word === "the") return beforeVowel ? "ði" : "ðə";
				return beforeVowel ? "tʊ" : "tə";
			})
			.join(" ")
			.replace(/(?: ?[,;:])+(?= ?[.,!?;:])/g, "")
			.replace(/ (?=[.,!?;:])/g, "")
			.replace(/^[.,!?;: ]+/, "");
	};
}
