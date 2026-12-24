import { toast } from "@odin/ui/sonner";
import { Switch } from "@odin/ui/switch";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { LuChevronRight } from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import {
	MAX_NIGHT_SESSIONS,
	useNextInLinePrompt,
} from "renderer/stores/next-in-line-prompt";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { useNightAgentIntro } from "../board/NightAgentIntro";
import { useReminders } from "../components/Reminders";
import { Btn, Page, SWITCH } from "./ui";

/** The full Settings screens, under the names this page uses for them. */
const SCREENS = [
	{
		title: "Everything else",
		links: [
			["Connections", "Slack, Gmail and your other accounts", "connections"],
			["Writing", "How Odin writes as you", "personalization"],
			["Notifications", "Banners and sound", "ringtones"],
			["Appearance", "Text size and links", "appearance"],
			["Keyboard", "Shortcuts", "keyboard"],
		],
	},
	{
		title: "For engineers",
		links: [
			["Running tasks", "Limits, Autopilot and chats", "sessions"],
			["Remote", "Run on another computer, phone access", "remote"],
			["Storage", "Disk space", "storage"],
			["Backlog", "How tasks are sorted", "backlog"],
			["Advanced", "Claude command and prompts", "advanced"],
		],
	},
] as const;

export function SimpleSettings() {
	const navigate = useNavigate();
	const setOn = useSimpleMode((s) => s.setOn);
	const { offHours, setOffHours } = useNextInLinePrompt();
	const night = useNightAgentIntro();
	const notifyAt = useReminders((s) => s.notifyAt);
	const setNotifyAt = useReminders((s) => s.setNotifyAt);
	const utils = electronTrpc.useUtils();
	const { data: canSend } = electronTrpc.slack.sendAllowed.useQuery();
	const setCanSend = electronTrpc.slack.setSendAllowed.useMutation({
		onSuccess: () => void utils.slack.sendAllowed.invalidate(),
		onError: (error) => toast.error(error.message),
	});

	return (
		<Page title="Settings">
			<Group title="General">
				<Row
					label="Simple mode"
					hint="Turn it off to see all of Odin. Your tasks stay the same."
				>
					<Toggle label="Simple mode" on onChange={() => setOn(false)} />
				</Row>
				<Row
					label="Let Odin send Slack messages"
					hint="Off: Odin writes drafts, and you send them."
				>
					<Toggle
						label="Let Odin send Slack messages"
						on={canSend ?? false}
						disabled={canSend === undefined || setCanSend.isPending}
						onChange={(allowed) => setCanSend.mutate({ allowed })}
					/>
				</Row>
				<Row label="Remind me at" hint="The time reminders come on their day.">
					<TimeField
						label="Remind me at"
						value={notifyAt}
						onChange={setNotifyAt}
					/>
				</Row>
			</Group>

			<Group title="Night">
				<Row
					label="Work at night"
					hint="Odin does the tasks you marked Run tonight while you sleep. Keep the computer plugged in and Odin open."
				>
					<Toggle
						label="Work at night"
						on={offHours.enabled}
						onChange={(enabled) =>
							enabled
								? night.gate(() => setOffHours({ enabled }))
								: setOffHours({ enabled })
						}
					/>
				</Row>
				<Row label="Hours">
					<TimeField
						label="From"
						value={offHours.start}
						onChange={(start) => setOffHours({ start })}
					/>
					<span className="text-muted-foreground">to</span>
					<TimeField
						label="To"
						value={offHours.end}
						onChange={(end) => setOffHours({ end })}
					/>
				</Row>
				<Row label="Most tasks in one night">
					<input
						type="number"
						aria-label="Most tasks in one night"
						min={1}
						max={MAX_NIGHT_SESSIONS}
						value={offHours.maxSessions}
						onChange={(e) => {
							const maxSessions = Math.round(e.target.valueAsNumber);
							if (maxSessions >= 1 && maxSessions <= MAX_NIGHT_SESSIONS)
								setOffHours({ maxSessions });
						}}
						className={INPUT}
					/>
				</Row>
			</Group>

			{SCREENS.map(({ title, links }) => (
				<Group key={title} title={title}>
					{links.map(([label, hint, screen]) => (
						<button
							key={screen}
							type="button"
							onClick={() => void navigate({ to: `/settings/${screen}` })}
							className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left outline-none hover:bg-secondary focus-visible:bg-secondary"
						>
							<span>
								<span className="block text-[15px] font-medium">{label}</span>
								<span className="block text-[13.5px] text-muted-foreground">
									{hint}
								</span>
							</span>
							<LuChevronRight
								className="size-4 shrink-0 text-muted-foreground"
								aria-hidden
							/>
						</button>
					))}
				</Group>
			))}
			<Btn className="self-start" onClick={() => setOn(false)}>
				Open the full Odin
			</Btn>
			{night.dialog}
		</Page>
	);
}

const INPUT =
	"h-[34px] rounded-[9px] border border-input bg-card px-2.5 text-[15px] outline-none focus-visible:border-ring";

function Group({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section>
			<h2 className="mb-2 text-[15px] font-bold">{title}</h2>
			<div className="divide-y divide-border overflow-hidden rounded-[12px] border border-border bg-card">
				{children}
			</div>
		</section>
	);
}

function Row({
	label,
	hint,
	children,
}: {
	label: string;
	hint?: string;
	children: ReactNode;
}) {
	return (
		<div className="flex items-center justify-between gap-6 px-5 py-3.5">
			<div>
				<p className="text-[15px] font-medium">{label}</p>
				{hint && <p className="text-[13.5px] text-muted-foreground">{hint}</p>}
			</div>
			<div className="flex shrink-0 items-center gap-2">{children}</div>
		</div>
	);
}

function Toggle({
	label,
	on,
	disabled,
	onChange,
}: {
	label: string;
	on: boolean;
	disabled?: boolean;
	onChange: (on: boolean) => void;
}) {
	return (
		<Switch
			aria-label={label}
			checked={on}
			disabled={disabled}
			onCheckedChange={onChange}
			className={SWITCH}
		/>
	);
}

function TimeField({
	label,
	value,
	onChange,
}: {
	label: string;
	value: string;
	onChange: (value: string) => void;
}) {
	return (
		<input
			type="time"
			aria-label={label}
			value={value}
			onChange={(e) => e.target.value && onChange(e.target.value)}
			className={INPUT}
		/>
	);
}
