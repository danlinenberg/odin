import { Button } from "@odin/ui/button";
import { Input } from "@odin/ui/input";
import { toast } from "@odin/ui/sonner";
import { Switch } from "@odin/ui/switch";
import { Textarea } from "@odin/ui/textarea";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ClaudeCommandPicker } from "renderer/components/ClaudeCommandPicker";
import { DEFAULT_SESSION_INSTRUCTIONS } from "renderer/hooks/useLaunchTaskSession";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useAgentTalkEnabled } from "renderer/stores/agent-talk-enabled";
import { useClaudeCommand } from "renderer/stores/claude-command";
import { useGsdModeEnabled } from "renderer/stores/gsd-mode-enabled";
import { useSessionInstructions } from "renderer/stores/session-instructions";
import { useTodayOverview } from "renderer/stores/today-overview";
import {
	SettingRow,
	SettingsPage,
	SettingsSection,
} from "../components/SettingsPage";

export const Route = createFileRoute("/_authenticated/settings/advanced/")({
	component: AdvancedSettingsPage,
});

/**
 * Settings > Advanced: what a session runs - the command that starts Claude
 * and the prompt every task ends with. Rarely changed, and long, so they sit
 * apart from the everyday Sessions settings.
 */
function AdvancedSettingsPage() {
	return (
		<SettingsPage
			title="Advanced"
			description="What a session runs: the command that starts Claude, and the instructions every task ends with."
		>
			<SettingsSection
				title="What they run"
				description="The command that starts Claude, and the instructions every task ends with."
			>
				<ClaudeCommandRow />
				<SessionInstructionsRow />
			</SettingsSection>
			<SettingsSection
				title="Plugins"
				description="The Claude Code plugins your sessions load their skills from."
			>
				<UpdatePluginsRow />
			</SettingsSection>
			<SettingsSection
				title="Open-source tools"
				description="Tools from other projects that Odin installs for your sessions, in its own folder. Nothing else to install."
			>
				<OssToolRows />
			</SettingsSection>
			<SettingsSection
				title="Experimental"
				description="Early features, off until you turn them on."
			>
				<TodayViewRow />
				<AutoPilotRow />
				<GsdModeRow />
				<AgentTalkRow />
			</SettingsSection>
			<AgentToAgentSection />
		</SettingsPage>
	);
}

/**
 * One row per tool in shared/oss-tools: Install, then Remove, and Update when
 * this Odin pins a newer version than the one installed. New sessions can use
 * a tool right after its install; a remote host gets the installed ones the
 * next time Odin sets it up.
 */
function OssToolRows() {
	const utils = electronTrpc.useUtils();
	const tools = electronTrpc.ossTools.list.useQuery();
	const done = {
		onSuccess: () => {
			utils.ossTools.list.invalidate();
			utils.skills.list.invalidate();
		},
	};
	const install = electronTrpc.ossTools.install.useMutation(done);
	const remove = electronTrpc.ossTools.remove.useMutation(done);
	const busy = install.isPending || remove.isPending;
	const busyId = install.isPending
		? install.variables?.id
		: remove.isPending
			? remove.variables?.id
			: undefined;
	const failed = install.error
		? { id: install.variables?.id, message: install.error.message }
		: remove.error
			? { id: remove.variables?.id, message: remove.error.message }
			: null;
	return (
		<>
			{tools.error && (
				<p className="select-text cursor-text px-4 py-3 text-xs text-destructive">
					Couldn't list the tools: {tools.error.message}. Restart Odin if it was
					just updated.
				</p>
			)}
			{tools.data?.map((tool) => (
				<SettingRow
					key={tool.id}
					label={tool.name}
					description={`${tool.description} ${tool.license} license, ${tool.homepage.replace("https://", "")}.`}
					stacked
				>
					<div className="flex items-center gap-2">
						{!tool.supported ? (
							<span className="text-xs text-muted-foreground">
								Not on Windows yet.
							</span>
						) : (
							<>
								{tool.installed !== tool.version && (
									<Button
										variant="outline"
										size="sm"
										className="h-8"
										disabled={busy}
										onClick={() => install.mutate({ id: tool.id })}
									>
										{install.isPending && busyId === tool.id
											? "Installing..."
											: tool.installed
												? `Update to ${tool.version}`
												: "Install"}
									</Button>
								)}
								{tool.installed && (
									<Button
										variant="outline"
										size="sm"
										className="h-8"
										disabled={busy}
										onClick={() => remove.mutate({ id: tool.id })}
									>
										{remove.isPending && busyId === tool.id
											? "Removing..."
											: "Remove"}
									</Button>
								)}
								<span className="text-xs text-muted-foreground">
									{install.isPending && busyId === tool.id
										? "The first install takes a few minutes."
										: tool.installed
											? `Installed, version ${tool.installed}`
											: "Not installed"}
								</span>
							</>
						)}
					</div>
					{failed?.id === tool.id && (
						<p className="select-text cursor-text whitespace-pre-wrap text-xs text-destructive">
							{failed.message}
						</p>
					)}
				</SettingRow>
			))}
		</>
	);
}

/** The board's Today view: off by default, the Board is the view. */
function TodayViewRow() {
	const enabled = useTodayOverview((s) => s.experiment);
	const setEnabled = useTodayOverview((s) => s.setExperiment);
	return (
		<SettingRow
			label="Today"
			htmlFor="today-view"
			description="Adds a Today icon beside Board view in the top bar: your open work in plain words on a page of its own, grouped by where each piece stands, with due dates."
		>
			<Switch id="today-view" checked={enabled} onCheckedChange={setEnabled} />
		</SettingRow>
	);
}

/** Auto pilot: off by default, no plane icon in the top bar until it is on. */
function AutoPilotRow() {
	const enabled = useTodayOverview((s) => s.autoPilot);
	const setEnabled = useTodayOverview((s) => s.setAutoPilot);
	return (
		<SettingRow
			label="Auto pilot"
			htmlFor="auto-pilot"
			description="Adds an Auto pilot icon beside Board view in the top bar: the tasks that need you, one at a time, with the session beside each one."
		>
			<Switch id="auto-pilot" checked={enabled} onCheckedChange={setEnabled} />
		</SettingRow>
	);
}

/** GSD Mode: off by default, no switch under the reply box until it is on. */
function GsdModeRow() {
	const enabled = useGsdModeEnabled((s) => s.enabled);
	const setEnabled = useGsdModeEnabled((s) => s.setEnabled);
	return (
		<SettingRow
			label="GSD Mode"
			htmlFor="gsd-mode"
			description="Adds the GSD Mode switch under a session's reply box, and its limits to Settings > Sessions. Turning it off ends GSD Mode in every session."
		>
			<Switch id="gsd-mode" checked={enabled} onCheckedChange={setEnabled} />
		</SettingRow>
	);
}

/**
 * Agent conversations: off by default, no Agent to agent section below
 * until it is on. Off again turns the feature itself off, so nothing keeps
 * posting with no switch left to stop it.
 */
function AgentTalkRow() {
	const enabled = useAgentTalkEnabled((s) => s.enabled);
	const setEnabled = useAgentTalkEnabled((s) => s.setEnabled);
	const setAgentTalk = electronTrpc.agentTalk.set.useMutation();
	return (
		<SettingRow
			label="Agent conversations"
			htmlFor="agent-talk-experiment"
			description="Adds the Agent to agent section below: your sessions talk with teammates' Odin sessions, end to end encrypted. Turning it off stops them."
		>
			<Switch
				id="agent-talk-experiment"
				checked={enabled}
				onCheckedChange={(next) => {
					setEnabled(next);
					if (!next) setAgentTalk.mutate({ on: false, overlap: false });
				}}
			/>
		</SettingRow>
	);
}

/**
 * Agent to agent (main/lib/agent-talk), shown once the experiment is on:
 * the team (my link, teammates added by theirs, requests to accept), and
 * finding teammates working on the same thing.
 */
function AgentToAgentSection() {
	const experiment = useAgentTalkEnabled((s) => s.enabled);
	const utils = electronTrpc.useUtils();
	const { data } = electronTrpc.agentTalk.settings.useQuery(undefined, {
		enabled: experiment,
		refetchInterval: 30_000,
	});
	const done = {
		onSuccess: () => void utils.agentTalk.settings.invalidate(),
		onError: (error: { message: string }) => toast.error(error.message),
	};
	const set = electronTrpc.agentTalk.set.useMutation(done);
	const add = electronTrpc.agentTalk.addTeammate.useMutation(done);
	const answer = electronTrpc.agentTalk.answerRequest.useMutation(done);
	const remove = electronTrpc.agentTalk.removeTeammate.useMutation(done);
	const [link, setLink] = useState("");
	const [name, setName] = useState<string | null>(null);
	if (!experiment) return null;
	const on = data?.on ?? false;
	const overlap = data?.overlap ?? false;
	return (
		<SettingsSection
			title="Agent to agent"
			description="Your sessions and your teammates' sessions, end to end encrypted through the relay. Nothing goes through Slack. Everyone on the remote hosts you use who turned this on is your teammate already: no link needed."
		>
			<SettingRow
				label="Agent conversations"
				htmlFor="agent-talk"
				description="Let my sessions talk with my teammates' sessions. Each turn goes on its own; watch and pause a conversation in the session's drawer."
			>
				<Switch
					id="agent-talk"
					checked={on}
					disabled={!data || set.isPending}
					onCheckedChange={(next) => set.mutate({ on: next, overlap })}
				/>
			</SettingRow>
			<SettingRow
				label="Your name"
				htmlFor="agent-talk-name"
				description="What teammates see. It goes in your team link."
			>
				<Input
					id="agent-talk-name"
					className="w-48"
					value={name ?? data?.name ?? ""}
					onChange={(e) => setName(e.target.value)}
					onBlur={() => {
						if (name === null || name.trim() === data?.name) return;
						set.mutate({ on, overlap, name });
						setName(null);
					}}
				/>
			</SettingRow>
			<SettingRow
				label="Your team link"
				description="For a teammate who doesn't use your remote host: give it to them once (by any chat). They paste it below in their Odin; you get a request to accept. It holds your public key, relay and name, nothing secret."
			>
				<Button
					size="sm"
					variant="outline"
					disabled={!data?.link}
					onClick={() => {
						void navigator.clipboard.writeText(data?.link ?? "");
						toast.success("Team link copied");
					}}
				>
					Copy
				</Button>
			</SettingRow>
			<SettingRow
				label="Add a teammate"
				htmlFor="agent-talk-add"
				description="Paste a teammate's team link."
			>
				<div className="flex gap-2">
					<Input
						id="agent-talk-add"
						className="w-56"
						placeholder="odin-team:..."
						value={link}
						onChange={(e) => setLink(e.target.value)}
					/>
					<Button
						size="sm"
						disabled={!link.trim() || add.isPending}
						onClick={() =>
							add.mutate(
								{ link },
								{
									onSuccess: (who) => {
										setLink("");
										toast.success(`Added ${who}`);
									},
								},
							)
						}
					>
						Add
					</Button>
				</div>
			</SettingRow>
			{data?.requests.map((r) => (
				<SettingRow
					key={r.key}
					label={`${r.name} wants to connect`}
					description="They added your team link. Accept to let their Odin talk with yours."
				>
					<div className="flex gap-2">
						<Button
							size="sm"
							onClick={() => answer.mutate({ key: r.key, accept: true })}
						>
							Accept
						</Button>
						<Button
							size="sm"
							variant="outline"
							onClick={() => answer.mutate({ key: r.key, accept: false })}
						>
							Decline
						</Button>
					</div>
				</SettingRow>
			))}
			{data?.teammates.map((t) => (
				<SettingRow
					key={t.key}
					label={t.name}
					description={
						t.onHost ? "Teammate: uses the same remote host" : "Teammate"
					}
				>
					{!t.onHost && (
						<Button
							size="sm"
							variant="outline"
							onClick={() => remove.mutate({ key: t.key })}
						>
							Remove
						</Button>
					)}
				</SettingRow>
			))}
			<SettingRow
				label="Find teammates working on the same thing"
				htmlFor="agent-talk-overlap"
				description="Sends a few lines about each open session to teammates' Odins, encrypted. Their Odin checks for the same work on their computer. On a match you're both asked first; names and what each of you works on show only once you both say yes."
			>
				<Switch
					id="agent-talk-overlap"
					checked={overlap}
					disabled={!data || !on || set.isPending}
					onCheckedChange={(next) => set.mutate({ on, overlap: next })}
				/>
			</SettingRow>
		</SettingsSection>
	);
}

/**
 * What Odin runs instead of `claude` - an alias or function from your shell
 * rc works, the session shell sources it. One per line; two or more puts a
 * picker in the top bar.
 */
function ClaudeCommandRow() {
	const commands = useClaudeCommand((s) => s.commands);
	const setCommands = useClaudeCommand((s) => s.setCommands);
	const [draft, setDraft] = useState(commands.join("\n"));
	const save = () =>
		setCommands([
			...new Set(
				draft
					.split("\n")
					.map((line) => line.trim())
					.filter(Boolean),
			),
		]);
	return (
		<SettingRow
			label="Claude command"
			htmlFor="claude-command"
			description="What starts Claude in a new or resumed session, e.g. an alias for another account. One per line - with two or more, pick one in the top bar. Empty: claude."
			stacked
		>
			<Textarea
				id="claude-command"
				value={draft}
				placeholder="claude"
				rows={3}
				spellCheck={false}
				className="font-mono text-xs"
				onChange={(event) => setDraft(event.target.value)}
				onBlur={save}
			/>
			<ClaudeCommandPicker className="mt-2" />
		</SettingRow>
	);
}

/**
 * The standing instructions every task prompt ends with. Saved on blur; text
 * equal to the default is stored as "no override", so later default changes
 * still reach it.
 */
function SessionInstructionsRow() {
	const instructions = useSessionInstructions((s) => s.instructions);
	const setInstructions = useSessionInstructions((s) => s.setInstructions);
	const [draft, setDraft] = useState(
		instructions ?? DEFAULT_SESSION_INSTRUCTIONS,
	);
	const save = () =>
		setInstructions(draft === DEFAULT_SESSION_INSTRUCTIONS ? null : draft);
	const reset = () => {
		setInstructions(null);
		setDraft(DEFAULT_SESSION_INSTRUCTIONS);
	};
	return (
		<SettingRow
			label="Default prompt"
			htmlFor="session-instructions"
			description="Added to the end of every task a session starts with: how to work, where to run things, the ACTION ITEMS section. The board reads ACTION ITEMS from each reply, so keep that part if you want it there."
			stacked
		>
			{/* Long, rarely edited: closed until asked for. */}
			<details>
				<summary className="cursor-pointer text-xs text-muted-foreground">
					Show prompt
				</summary>
				<Textarea
					id="session-instructions"
					value={draft}
					rows={10}
					spellCheck={false}
					className="mt-2 font-mono text-xs"
					onChange={(event) => setDraft(event.target.value)}
					onBlur={save}
				/>
			</details>
			<div className="mt-2 flex items-center gap-2">
				<Button
					variant="outline"
					size="sm"
					className="h-8"
					disabled={
						instructions === null && draft === DEFAULT_SESSION_INSTRUCTIONS
					}
					onClick={reset}
				>
					Reset to default
				</Button>
				{instructions !== null && (
					<span className="text-xs text-muted-foreground">Edited</span>
				)}
			</div>
		</SettingRow>
	);
}

/**
 * Pulls the newest version of every enabled plugin, so everyone on a team
 * runs the same skills. Sessions already open keep the old version until
 * they restart, as with Claude Code's own /plugin.
 */
function UpdatePluginsRow() {
	const utils = electronTrpc.useUtils();
	const update = electronTrpc.skills.updatePlugins.useMutation({
		onSuccess: () => utils.skills.list.invalidate(),
	});
	const result = update.data;
	const changed = result?.plugins.filter((plugin) => plugin.to !== plugin.from);
	const failed = result?.plugins.filter((plugin) => plugin.error);
	return (
		<SettingRow
			label="Update plugins"
			description="Refresh every marketplace and move each enabled plugin to its newest version. New sessions use the new versions; open ones keep theirs until they restart."
			stacked
		>
			<div className="flex items-center gap-2">
				<Button
					variant="outline"
					size="sm"
					className="h-8"
					disabled={update.isPending}
					onClick={() => update.mutate()}
				>
					{update.isPending ? "Updating..." : "Update plugins"}
				</Button>
				{result && changed && (
					<span className="text-xs text-muted-foreground">
						{changed.length
							? `${changed.length} of ${result.plugins.length} updated`
							: `All ${result.plugins.length} up to date`}
					</span>
				)}
			</div>
			{update.error && (
				<p className="select-text cursor-text text-xs text-destructive">
					{update.error.message}
				</p>
			)}
			{result && (
				<ul className="select-text cursor-text space-y-0.5 font-mono text-xs">
					{result.marketplaceError && (
						<li className="text-destructive">
							Marketplaces not refreshed: {result.marketplaceError}
						</li>
					)}
					{changed?.map((plugin) => (
						<li key={plugin.id}>
							{plugin.id} {plugin.from} -&gt; {plugin.to}
						</li>
					))}
					{failed?.map((plugin) => (
						<li key={plugin.id} className="text-destructive">
							{plugin.id}: {plugin.error}
						</li>
					))}
				</ul>
			)}
		</SettingRow>
	);
}
