import { Button } from "@odin/ui/button";
import { Input } from "@odin/ui/input";
import { toast } from "@odin/ui/sonner";
import { Switch } from "@odin/ui/switch";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { LuPlus, LuX } from "react-icons/lu";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useAgentTalkEnabled } from "renderer/stores/agent-talk-enabled";
import {
	SettingRow,
	SettingsPage,
	SettingsSection,
} from "../components/SettingsPage";

export const Route = createFileRoute(
	"/_authenticated/settings/personalization/",
)({
	component: PersonalizationSettingsPage,
});

/**
 * Settings > Personalization: Odin fitted to you - for now, drafts a session
 * writes for you to send, in your own voice.
 */
function PersonalizationSettingsPage() {
	const agentTalk = useAgentTalkEnabled((s) => s.enabled);
	return (
		<SettingsPage
			title="Personalization"
			description="How Odin fits itself to you."
		>
			<SettingsSection
				title="Your voice"
				description="Drafts a session writes for you to send - Slack replies, Jira and GitHub comments - follow a guide Odin learns from your own Slack messages. It retrains once a day on its own."
			>
				<VoiceRows />
			</SettingsSection>
			<SettingsSection
				title="Slack"
				description="What a session may do in Slack on your behalf."
			>
				<SlackSendRow />
				{agentTalk && <AgentTalkRows />}
			</SettingsSection>
		</SettingsPage>
	);
}

/**
 * Off (default): sessions only draft Slack messages, and the send and
 * schedule tools are denied in Claude's settings here and on a remote host.
 */
function SlackSendRow() {
	const utils = electronTrpc.useUtils();
	const { data: allowed } = electronTrpc.slack.sendAllowed.useQuery();
	const setAllowed = electronTrpc.slack.setSendAllowed.useMutation({
		onSuccess: () => void utils.slack.sendAllowed.invalidate(),
		onError: (error) => toast.error(error.message),
	});
	return (
		<SettingRow
			label="Let sessions send Slack messages"
			htmlFor="slack-send-allowed"
			description="Off: sessions can only write drafts, which wait in Slack for you to send. On: a session can send or schedule a message as you when you ask it to. Sessions still draft by default."
		>
			<Switch
				id="slack-send-allowed"
				checked={allowed ?? false}
				disabled={allowed === undefined || setAllowed.isPending}
				onCheckedChange={(next) => setAllowed.mutate({ allowed: next })}
			/>
		</SettingRow>
	);
}

/**
 * Agent conversations (main/lib/agent-talk): sessions talk with other
 * people's sessions in #odin-to-odin, and may announce what they work on.
 */
function AgentTalkRows() {
	const utils = electronTrpc.useUtils();
	const { data } = electronTrpc.slack.agentTalk.useQuery();
	const set = electronTrpc.slack.setAgentTalk.useMutation({
		onSuccess: () => void utils.slack.agentTalk.invalidate(),
		onError: (error) => toast.error(error.message),
	});
	const on = data?.on ?? false;
	const announce = data?.announce ?? false;
	const overlap = data?.overlap ?? false;
	return (
		<>
			<SettingRow
				label="Agent conversations"
				htmlFor="agent-talk"
				description="Let my sessions talk with other people's sessions in a Slack thread in #odin-to-odin. Join that channel to take part. Turns post on their own; a ✋ on a thread pauses it. Needs Let sessions send Slack messages."
			>
				<Switch
					id="agent-talk"
					checked={on}
					disabled={!data || set.isPending}
					onCheckedChange={(next) =>
						set.mutate({ on: next, announce, overlap })
					}
				/>
			</SettingRow>
			<SettingRow
				label="Tell other Odins what I'm working on"
				htmlFor="agent-talk-announce"
				description="Posts the Jira ticket or GitHub link each session works on in #odin-to-odin, so a teammate's Odin can spot the same work. Only the link, never the session's text."
			>
				<Switch
					id="agent-talk-announce"
					checked={announce}
					disabled={!data || !on || set.isPending}
					onCheckedChange={(next) =>
						set.mutate({ on, announce: next, overlap })
					}
				/>
			</SettingRow>
			<SettingRow
				label="Find teammates working on the same thing"
				htmlFor="agent-talk-overlap"
				description="Swaps a few lines about each open session with opted-in teammates' Odins, end to end encrypted through the relay. Their Odin checks for the same work on their computer. On a match you're both asked first; names and what each of you works on show only once you both say yes."
			>
				<Switch
					id="agent-talk-overlap"
					checked={overlap}
					disabled={!data || !on || set.isPending}
					onCheckedChange={(next) =>
						set.mutate({ on, announce, overlap: next })
					}
				/>
			</SettingRow>
		</>
	);
}

/** "3 hours ago" for a stored ISO time; "never" when there is none. */
function ago(iso: string | null): string {
	if (!iso) return "never";
	const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes} min ago`;
	const hours = Math.round(minutes / 60);
	return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

/**
 * The voice guide (main/lib/voice-profile.ts): on/off, Train now, what it
 * learned, and the corrections sessions recorded. Polls while training runs.
 */
function VoiceRows() {
	const utils = electronTrpc.useUtils();
	const { data: voice } = electronTrpc.voice.get.useQuery(undefined, {
		refetchInterval: (query) => (query.state.data?.training ? 2000 : false),
	});
	const refresh = () => void utils.voice.get.invalidate();
	const onError = (error: { message: string }) => toast.error(error.message);
	const setEnabled = electronTrpc.voice.setEnabled.useMutation({
		onSuccess: refresh,
		onError,
	});
	const train = electronTrpc.voice.train.useMutation({
		onSuccess: refresh,
		onError,
	});
	const setNotes = electronTrpc.voice.setNotes.useMutation({
		onSuccess: refresh,
		onError,
	});
	const enabled = voice?.enabled ?? true;
	const training = voice?.training || train.isPending;

	return (
		<>
			<SettingRow
				label="Write drafts in my voice"
				htmlFor="voice-enabled"
				description="Off: Odin stops learning from your messages and sessions write drafts in their own plain style."
			>
				<Switch
					id="voice-enabled"
					checked={enabled}
					disabled={!voice || setEnabled.isPending}
					onCheckedChange={(next) => setEnabled.mutate({ enabled: next })}
				/>
			</SettingRow>
			<SettingRow
				label="Train now"
				description={`Reads your recent sent Slack messages and rewrites the guide. Learned from ${voice?.samples ?? 0} messages; trained ${ago(voice?.trainedAt ?? null)}, guide updated ${ago(voice?.updatedAt ?? null)}.`}
			>
				<Button
					variant="outline"
					size="sm"
					className="h-8"
					disabled={!enabled || training}
					onClick={() => train.mutate()}
				>
					{training ? "Training…" : "Train now"}
				</Button>
			</SettingRow>
			{voice?.error && !training && (
				<p className="select-text cursor-text text-xs text-destructive">
					{voice.error}
				</p>
			)}
			<SettingRow
				label="What Odin learned"
				description="The guide a session reads before it drafts a message for you."
				stacked
			>
				<div className="max-h-96 select-text cursor-text overflow-auto rounded-md bg-muted px-4 py-3 text-xs leading-relaxed">
					{voice?.guide ? (
						<ReactMarkdown
							remarkPlugins={[[remarkGfm, { singleTilde: false }]]}
							components={{
								ul: ({ children }) => (
									<ul className="flex list-disc flex-col gap-2 pl-4">
										{children}
									</ul>
								),
								ol: ({ children }) => (
									<ol className="flex list-decimal flex-col gap-2 pl-4">
										{children}
									</ol>
								),
								p: ({ children }) => <p className="my-2">{children}</p>,
								strong: ({ children }) => (
									<strong className="font-semibold text-foreground">
										{children}
									</strong>
								),
								code: ({ children }) => (
									<code className="rounded bg-background/60 px-1 font-mono">
										{children}
									</code>
								),
							}}
						>
							{voice.guide}
						</ReactMarkdown>
					) : (
						"Nothing yet - press Train now."
					)}
				</div>
			</SettingRow>
			<SettingRow
				label="Corrections"
				description="Sessions add one when you correct how a draft sounds; they always win over what Odin learned."
				stacked
			>
				<CorrectionRows
					notes={voice?.notes ?? []}
					onChange={(notes) => setNotes.mutate({ notes })}
				/>
			</SettingRow>
		</>
	);
}

/**
 * The voice corrections, one row each: edit in place (saved on blur), remove
 * with the X, add a new one at the bottom.
 */
function CorrectionRows({
	notes,
	onChange,
}: {
	notes: string[];
	onChange: (notes: string[]) => void;
}) {
	const [drafts, setDrafts] = useState<Record<number, string>>({});
	const [adding, setAdding] = useState("");

	const save = (index: number) => {
		const draft = drafts[index];
		setDrafts(({ [index]: _, ...rest }) => rest);
		if (draft === undefined || draft === notes[index]) return;
		onChange(notes.map((note, i) => (i === index ? draft : note)));
	};
	const add = () => {
		if (!adding.trim()) return;
		onChange([...notes, adding]);
		setAdding("");
	};

	return (
		<div className="flex flex-col gap-1.5">
			{notes.length === 0 && (
				<p className="text-xs text-muted-foreground">No corrections yet.</p>
			)}
			{notes.map((note, index) => (
				<div key={note} className="group/note flex items-center gap-2">
					<Input
						value={drafts[index] ?? note}
						aria-label={`Correction ${index + 1}`}
						className="h-8 min-w-0 flex-1 text-xs"
						onChange={(event) =>
							setDrafts((now) => ({ ...now, [index]: event.target.value }))
						}
						onBlur={() => save(index)}
						onKeyDown={(event) => {
							if (event.key === "Enter") event.currentTarget.blur();
						}}
					/>
					<Button
						type="button"
						variant="ghost"
						size="icon-sm"
						aria-label={`Remove correction ${index + 1}`}
						className="h-8 w-8 shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
						onClick={() => onChange(notes.filter((_, i) => i !== index))}
					>
						<LuX className="h-3.5 w-3.5" />
					</Button>
				</div>
			))}
			<div className="flex items-center gap-2">
				<Input
					value={adding}
					placeholder="Add a correction, e.g. no sign-off"
					aria-label="New correction"
					className="h-8 min-w-0 flex-1 text-xs"
					onChange={(event) => setAdding(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter") add();
					}}
				/>
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					aria-label="Add correction"
					className="h-8 w-8 shrink-0 text-muted-foreground"
					disabled={!adding.trim()}
					onClick={add}
				>
					<LuPlus className="h-3.5 w-3.5" />
				</Button>
			</div>
		</div>
	);
}
