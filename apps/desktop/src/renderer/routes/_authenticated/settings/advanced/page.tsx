import { Button } from "@odin/ui/button";
import { Input } from "@odin/ui/input";
import { Textarea } from "@odin/ui/textarea";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ClaudeCommandPicker } from "renderer/components/ClaudeCommandPicker";
import { DEFAULT_SESSION_INSTRUCTIONS } from "renderer/hooks/useLaunchTaskSession";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useClaudeCommand } from "renderer/stores/claude-command";
import { useSessionInstructions } from "renderer/stores/session-instructions";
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
				title="Secrets"
				description="Keys and tokens your sessions use without seeing them. Each is an env var in new sessions, here and on your remote host. Odin puts [secret NAME] in place of its value in what a command prints, so the value stays out of the transcript and is never sent to Claude."
			>
				<SecretsRow />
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
 * Settings > Advanced > Secrets: add one by name and value, remove one by
 * name. The value goes one way: Odin keeps it encrypted and never shows it.
 */
function SecretsRow() {
	const utils = electronTrpc.useUtils();
	const names = electronTrpc.secrets.names.useQuery();
	const [name, setName] = useState("");
	const [value, setValue] = useState("");
	const done = { onSuccess: () => utils.secrets.names.invalidate() };
	const save = electronTrpc.secrets.save.useMutation({
		onSuccess: () => {
			setName("");
			setValue("");
			done.onSuccess();
		},
	});
	const remove = electronTrpc.secrets.remove.useMutation(done);
	return (
		<SettingRow
			label="Secrets"
			description="New sessions get them; a session already open keeps what it started with."
			stacked
		>
			{(names.data ?? []).map((saved) => (
				<div key={saved} className="flex items-center gap-2 py-1">
					<code className="text-xs">${saved}</code>
					<span className="text-xs text-muted-foreground">saved</span>
					<Button
						variant="ghost"
						size="sm"
						className="ml-auto h-7"
						disabled={remove.isPending}
						onClick={() => remove.mutate({ name: saved })}
					>
						Remove
					</Button>
				</div>
			))}
			<form
				className="mt-2 flex items-center gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					save.mutate({ name, value });
				}}
			>
				<Input
					aria-label="Secret name"
					placeholder="NAME"
					value={name}
					spellCheck={false}
					className="h-8 w-48 font-mono text-xs"
					onChange={(event) => setName(event.target.value)}
				/>
				<Input
					aria-label="Secret value"
					type="password"
					placeholder="Value"
					value={value}
					autoComplete="off"
					className="h-8 flex-1 text-xs"
					onChange={(event) => setValue(event.target.value)}
				/>
				<Button
					type="submit"
					size="sm"
					className="h-8"
					disabled={!name.trim() || !value || save.isPending}
				>
					Add
				</Button>
			</form>
			{save.error && (
				<p className="mt-1 select-text cursor-text text-xs text-destructive">
					{save.error.message}
				</p>
			)}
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
