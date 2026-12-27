import { cn } from "@odin/ui/utils";
import { useState } from "react";
import { LuLoaderCircle } from "react-icons/lu";
import { MarkdownRenderer } from "renderer/components/MarkdownRenderer";
import { openUrl } from "renderer/stores/in-app-browser";
import { BUTTON } from "../components/pill";
import { COMPACT_MARKDOWN } from "../components/TranscriptView";
import { lockWhileAnswering } from "./menu-lock";
import {
	answerKeys,
	answerText,
	chatAboutKeys,
	hasPreview,
	oneLine,
	type Question,
} from "./prompt-keys";
import {
	menuKeys,
	type ScreenAside,
	type ScreenAuth,
	type ScreenMenu,
} from "./screen-menu";

export { answerKeys, chatAboutKeys, hasPreview, oneLine };

/** AskUserQuestion, answered in the chat - its menu only draws in the TUI. */
export function QuestionCard({
	input,
	onKeys,
}: {
	input: Record<string, unknown>;
	/** `text` says the same in words, for a Claude with no menu up. */
	onKeys: (keys: string[], text?: string) => void;
}) {
	const questions = (
		Array.isArray(input.questions) ? input.questions : []
	) as Question[];
	const [picks, setPicks] = useState<number[][]>(() => questions.map(() => []));
	const [others, setOthers] = useState<string[]>(() => questions.map(() => ""));
	const [sent, setSent] = useState(false);
	const single = questions.length === 1 && !questions[0]?.multiSelect;
	const ready = questions.every(
		(_, i) => (picks[i]?.length ?? 0) > 0 || !!oneLine(others[i]),
	);
	const send = (keys: string[], text?: string) => {
		setSent(true);
		onKeys(keys, text);
	};
	const submit = () => {
		if (ready && !sent)
			send(
				answerKeys(questions, picks, others),
				answerText(questions, picks, others),
			);
	};
	const pick = (qi: number, oi: number) => {
		const question = questions[qi];
		const next = picks.map((list, i) =>
			i !== qi
				? list
				: question?.multiSelect
					? list.includes(oi)
						? list.filter((x) => x !== oi)
						: [...list, oi]
					: [oi],
		);
		setPicks(next);
		// A single-choice answer is a pick or typed text, never both.
		if (!question?.multiSelect)
			setOthers(others.map((text, i) => (i === qi ? "" : text)));
		// One single-choice question: the click is the answer, like the menu.
		if (single) send(answerKeys(questions, next), answerText(questions, next));
	};
	const type = (qi: number, text: string) => {
		setOthers(others.map((old, i) => (i === qi ? text : old)));
		if (!questions[qi]?.multiSelect && text)
			setPicks(picks.map((list, i) => (i === qi ? [] : list)));
	};
	return (
		<div className="rounded-xl border border-attention/35 bg-attention/[0.07] px-4 py-3">
			<div className="mb-2 text-[11px] font-semibold uppercase tracking-[.08em] text-attention">
				Claude is asking
			</div>
			<div className="space-y-4">
				{questions.map((question, qi) => (
					<div key={`${qi}-${question.question}`}>
						<div className="mb-2 text-[14px] text-foreground">
							{question.question}
							{question.multiSelect && (
								<span className="ml-2 text-[11px] text-muted-foreground">
									pick any
								</span>
							)}
						</div>
						<div className="flex flex-col gap-1">
							{(question.options ?? []).map((option, oi) => {
								const chosen = picks[qi]?.includes(oi);
								return (
									<button
										key={`${oi}-${option.label}`}
										type="button"
										disabled={sent}
										title={option.description}
										onClick={() => pick(qi, oi)}
										className={cn(
											"flex w-full min-w-0 items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-[13px] transition-[background-color,border-color,opacity,transform] duration-150 active:scale-[.99]",
											chosen
												? "border-primary bg-primary/20 text-foreground"
												: "border-border bg-secondary text-soft-foreground hover:bg-accent hover:text-foreground",
											sent && (chosen ? "animate-pulse" : "opacity-40"),
										)}
									>
										<span className="shrink-0 font-medium">{option.label}</span>
										{option.description &&
											option.description !== option.label && (
												<span className="min-w-0 truncate text-[12px] text-muted-foreground">
													{option.description}
												</span>
											)}
										{sent && chosen && (
											<LuLoaderCircle className="ml-auto size-3.5 shrink-0 animate-spin" />
										)}
									</button>
								);
							})}
						</div>
						{!hasPreview(question) && (
							<input
								value={others[qi] ?? ""}
								disabled={sent}
								aria-label={`Other answer to: ${question.question ?? "the question"}`}
								onChange={(event) => type(qi, event.target.value)}
								onKeyDown={(event) => {
									if (event.key === "Enter" && !event.nativeEvent.isComposing) {
										event.preventDefault();
										submit();
									}
								}}
								placeholder={
									question.multiSelect
										? "Something else? Type it here"
										: "Or type your own answer"
								}
								className={cn(
									"mt-2 w-full rounded-[7px] border bg-background px-2.5 py-1.5 text-[13px] text-foreground outline-none focus:border-primary/60 disabled:opacity-60",
									oneLine(others[qi]) ? "border-primary" : "border-border",
								)}
							/>
						)}
					</div>
				))}
			</div>
			<div className="mt-3 flex flex-wrap items-center gap-3">
				{(!single || oneLine(others[0])) && (
					<button
						type="button"
						disabled={!ready || sent}
						onClick={submit}
						className={cn(
							"rounded-[7px] px-3 py-1.5 text-xs font-semibold disabled:opacity-50",
							BUTTON.primary,
						)}
					>
						{sent ? "Sending…" : single ? "Send answer" : "Submit answers"}
					</button>
				)}
				{single && (
					<button
						type="button"
						disabled={sent}
						onClick={() => send(chatAboutKeys(questions))}
						className="text-[12px] text-muted-foreground hover:text-foreground disabled:opacity-60"
					>
						Chat about this
					</button>
				)}
			</div>
		</div>
	);
}

/**
 * ExitPlanMode, decided in the chat. Option 1 approves (whatever mode it
 * names); option 3 is the "tell Claude what to change" field.
 */
export function PlanCard({
	input,
	onKeys,
}: {
	input: Record<string, unknown>;
	/** `text` says the same in words, for a Claude with no menu up. */
	onKeys: (keys: string[], text?: string) => void;
}) {
	const [feedback, setFeedback] = useState("");
	const [sent, setSent] = useState(false);
	const plan = typeof input.plan === "string" ? input.plan : "";
	return (
		<div className="rounded-xl border border-attention/35 bg-attention/[0.07] px-4 py-3">
			<div className="mb-2 text-[11px] font-semibold uppercase tracking-[.08em] text-attention">
				Claude's plan - ready to start?
			</div>
			{plan && (
				<div className="mb-3 max-h-[360px] overflow-y-auto rounded-lg border border-border bg-background/60 px-3 py-2">
					<MarkdownRenderer
						content={plan}
						style="default"
						allowHtml={false}
						className={COMPACT_MARKDOWN}
					/>
				</div>
			)}
			<div className="flex flex-wrap items-center gap-2">
				<button
					type="button"
					disabled={sent}
					onClick={() => {
						setSent(true);
						onKeys(["1"], "I approve the plan. Go ahead.");
					}}
					className={cn(
						"rounded-[7px] px-3 py-1.5 text-xs font-semibold disabled:opacity-50",
						BUTTON.primary,
					)}
				>
					Approve
				</button>
				<input
					value={feedback}
					disabled={sent}
					onChange={(event) => setFeedback(event.target.value)}
					placeholder="Or tell Claude what to change"
					className="min-w-[240px] flex-1 rounded-[7px] border border-border bg-background px-2.5 py-1.5 text-[13px] text-foreground outline-none focus:border-primary/60"
				/>
				<button
					type="button"
					disabled={sent || !feedback.trim()}
					onClick={() => {
						setSent(true);
						onKeys(
							["3", feedback.trim(), "\r"],
							`Change the plan: ${feedback.trim()}`,
						);
					}}
					className={cn(
						"rounded-[7px] px-3 py-1.5 text-xs font-semibold disabled:opacity-50",
						BUTTON.secondary,
					)}
				>
					Ask for changes
				</button>
			</div>
		</div>
	);
}

/**
 * Any other pick-one menu the TUI draws (a startup warning, folder trust, a
 * slash-command picker), mirrored from the screen - it never reaches the
 * transcript.
 */
export function ScreenMenuCard({
	menu,
	onKeys,
	onPick,
}: {
	menu: ScreenMenu;
	onKeys: (keys: string[]) => Promise<unknown>;
	/** Picks a row and says whether Enter went out; without it the keys go blind. */
	onPick?: (index: number) => Promise<boolean>;
}) {
	const [sent, setSent] = useState(false);
	return (
		<div className="rounded-xl border border-attention/35 bg-attention/[0.07] px-4 py-3">
			<div className="mb-2 text-[11px] font-semibold uppercase tracking-[.08em] text-attention">
				The terminal is asking
			</div>
			{menu.title && (
				<div className="mb-3 max-h-[240px] select-text cursor-text overflow-y-auto whitespace-pre-wrap text-[13px] text-soft-foreground">
					{menu.title}
				</div>
			)}
			<div className="flex flex-wrap gap-2">
				{menu.options.map((option, index) => (
					<button
						key={`${index}-${option}`}
						type="button"
						disabled={sent}
						onClick={() =>
							void lockWhileAnswering(
								() => (onPick ? onPick(index) : onKeys(menuKeys(menu, index))),
								setSent,
							)
						}
						className={cn(
							"max-w-full rounded-lg border px-3 py-1.5 text-left text-[13px] font-medium disabled:opacity-60",
							index === menu.selected
								? "border-primary/60 bg-primary/10 text-foreground"
								: "border-border bg-secondary text-soft-foreground hover:bg-accent hover:text-foreground",
						)}
					>
						{option}
					</button>
				))}
				{menu.escape && (
					<button
						type="button"
						disabled={sent}
						onClick={() =>
							void lockWhileAnswering(() => onKeys(["\x1b"]), setSent)
						}
						className="rounded-lg px-3 py-1.5 text-[13px] text-muted-foreground hover:text-foreground disabled:opacity-60"
					>
						{menu.escape}
					</button>
				)}
			</div>
		</div>
	);
}

/**
 * /mcp's sign-in step. The browser Claude opens is on the machine Claude runs
 * on, which for a remote session isn't yours - so the card opens the URL here.
 */
export function ScreenAuthCard({
	auth,
	onKeys,
}: {
	auth: ScreenAuth;
	onKeys: (keys: string[]) => void;
}) {
	const [sent, setSent] = useState(false);
	const send = (keys: string[]) => {
		setSent(true);
		onKeys(keys);
	};
	return (
		<div className="rounded-xl border border-attention/35 bg-attention/[0.07] px-4 py-3">
			<div className="mb-2 text-[11px] font-semibold uppercase tracking-[.08em] text-attention">
				The terminal is asking
			</div>
			<div className="mb-3 text-[13px] text-soft-foreground">
				{auth.title}: sign in, then come back here.
			</div>
			<div className="flex flex-wrap gap-2">
				<button
					type="button"
					onClick={() => openUrl(auth.url)}
					className={cn(
						"rounded-[7px] px-3 py-1.5 text-xs font-semibold",
						BUTTON.primary,
					)}
				>
					Open sign-in page
				</button>
				<button
					type="button"
					disabled={sent}
					onClick={() => send(["\r"])}
					className={cn(
						"rounded-[7px] px-3 py-1.5 text-xs font-semibold disabled:opacity-50",
						BUTTON.secondary,
					)}
				>
					I've signed in
				</button>
				<button
					type="button"
					disabled={sent}
					onClick={() => send(["\x1b"])}
					className="rounded-lg px-3 py-1.5 text-[13px] text-muted-foreground hover:text-foreground disabled:opacity-60"
				>
					Back
				</button>
			</div>
		</div>
	);
}

/** A dialog the menu reader couldn't parse: its text, answered in the terminal. */
export function ScreenDialogCard({
	text,
	onShowTerminal,
}: {
	text: string;
	onShowTerminal: () => void;
}) {
	return (
		<div className="rounded-xl border border-attention/35 bg-attention/[0.07] px-4 py-3">
			<div className="mb-2 text-[11px] font-semibold uppercase tracking-[.08em] text-attention">
				The terminal is asking
			</div>
			<div className="mb-3 max-h-[240px] select-text cursor-text overflow-y-auto whitespace-pre-wrap font-mono text-[12px] text-soft-foreground">
				{text}
			</div>
			<button
				type="button"
				onClick={onShowTerminal}
				className="rounded-lg border border-primary/60 bg-primary/10 px-3 py-1.5 text-[13px] font-medium text-foreground hover:bg-primary/15"
			>
				Answer in Terminal View
			</button>
		</div>
	);
}

/** A `/btw` answer, mirrored from the screen; Close sends the Esc it waits for. */
export function ScreenAsideCard({
	aside,
	onClose,
}: {
	aside: ScreenAside;
	onClose: () => void;
}) {
	return (
		<div className="rounded-xl border border-border bg-secondary/40 px-4 py-3">
			<div className="mb-2 text-[11px] font-semibold uppercase tracking-[.08em] text-muted-foreground">
				{aside.question}
			</div>
			<div className="mb-3 max-h-[320px] select-text cursor-text overflow-y-auto whitespace-pre-wrap text-[13px] text-foreground">
				{aside.answer ?? "Answering..."}
			</div>
			<button
				type="button"
				onClick={onClose}
				className="rounded-lg border border-border bg-secondary px-3 py-1.5 text-[13px] font-medium text-soft-foreground hover:bg-accent hover:text-foreground"
			>
				Close
			</button>
		</div>
	);
}
