import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { LuArrowRight, LuPlug } from "react-icons/lu";
import odinMarkDark from "renderer/assets/odin-mark/odin-mark-dark.png";
import odinMarkLight from "renderer/assets/odin-mark/odin-mark-light.png";
import { isHotkey } from "renderer/hotkeys";
import { Btn } from "./ui";
import type { useCreateTask } from "./use-create-task";

/** Jobs that need no account and no code, so the first one can be any of them. */
const EXAMPLES = [
	"Plan a two-hour team offsite. Ask me about the budget and the people first.",
	"Turn my rough notes into a clear one-page summary. I'll paste the notes.",
	"Compare three tools for sharing files with customers, and recommend one.",
];

/** What Odin shows before there is any task: one box, and nothing else to learn. */
export function Welcome({
	create,
	onCreated,
}: {
	create: ReturnType<typeof useCreateTask>;
	onCreated: (key: string) => void;
}) {
	const navigate = useNavigate();
	const [text, setText] = useState("");
	const [starting, setStarting] = useState(false);
	const start = async () => {
		setStarting(true);
		const key = await create(text, "now");
		setStarting(false);
		if (key) onCreated(key);
	};
	return (
		<div className="h-full overflow-y-auto">
			<div className="mx-auto flex min-h-full max-w-[660px] flex-col justify-center gap-6 px-6 py-10">
				<header className="flex flex-col items-center gap-3 text-center">
					<img
						src={odinMarkLight}
						alt=""
						className="size-14 object-contain dark:hidden"
					/>
					<img
						src={odinMarkDark}
						alt=""
						className="hidden size-14 object-contain dark:block"
					/>
					<h1 className="text-[28px] font-bold">What can Odin do for you?</h1>
					<p className="text-[15px] text-muted-foreground">
						Write it the way you'd ask a colleague. Odin works on it, and asks
						you when it needs something.
					</p>
				</header>
				<form
					onSubmit={(e) => {
						e.preventDefault();
						void start();
					}}
					className="flex flex-col gap-3 rounded-[14px] border border-primary/40 bg-card p-4 shadow-[0_0_40px_-12px_color-mix(in_oklab,var(--primary)_60%,transparent)]"
				>
					<textarea
						// biome-ignore lint/a11y/noAutofocus: this box is the whole screen
						autoFocus
						dir="auto"
						rows={3}
						aria-label="What needs doing?"
						placeholder="What needs doing?"
						value={text}
						onChange={(e) => setText(e.target.value)}
						onKeyDown={(e) => {
							if (isHotkey("SUBMIT", e.nativeEvent))
								e.currentTarget.form?.requestSubmit();
						}}
						className="max-h-[40vh] w-full resize-none bg-transparent text-[16px] leading-[24px] outline-none [field-sizing:content] placeholder:text-muted-foreground"
					/>
					<Btn
						primary
						type="submit"
						disabled={!text.trim() || starting}
						className="self-end"
					>
						{starting ? "Starting..." : "Start"}
						<LuArrowRight className="size-4" aria-hidden />
					</Btn>
				</form>
				<section className="flex flex-col gap-1">
					<h2 className="px-3 text-[13px] text-muted-foreground">
						Or try one of these
					</h2>
					{EXAMPLES.map((example) => (
						<button
							key={example}
							type="button"
							onClick={() => setText(example)}
							className="rounded-[9px] px-3 py-2 text-left text-[14px] text-soft-foreground outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
						>
							{example}
						</button>
					))}
				</section>
				<div className="flex items-center gap-4 rounded-[12px] border border-border px-4 py-3">
					<LuPlug className="size-5 shrink-0 text-primary-ink" aria-hidden />
					<p className="min-w-0 flex-1 text-[14px] text-muted-foreground">
						<b className="block text-foreground">Already have a to-do list?</b>
						Odin can find what waits for you in Slack, Gmail and more.
					</p>
					<Btn onClick={() => navigate({ to: "/settings/connections" })}>
						Connect
					</Btn>
				</div>
			</div>
		</div>
	);
}
