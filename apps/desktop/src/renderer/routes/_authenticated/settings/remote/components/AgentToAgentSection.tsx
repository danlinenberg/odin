import { Button } from "@odin/ui/button";
import { Input } from "@odin/ui/input";
import { toast } from "@odin/ui/sonner";
import { Switch } from "@odin/ui/switch";
import { useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { SettingRow, SettingsSection } from "../../components/SettingsPage";

/**
 * Settings > Remote > Agent to agent (main/lib/agent-talk): the switch, on
 * unless turned off, then the team (my link, teammates added by theirs,
 * requests to accept). Off stops every conversation and hides the rest.
 */
export function AgentToAgentSection() {
	const utils = electronTrpc.useUtils();
	const { data } = electronTrpc.agentTalk.settings.useQuery(undefined, {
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
	return (
		<SettingsSection
			title="Agent to agent"
			description="Your sessions and your teammates' sessions, end to end encrypted through the relay. Nothing goes through Slack. Everyone on the remote hosts you use who has this on is your teammate already: no link needed."
		>
			<SettingRow
				label="Agent conversations"
				htmlFor="agent-talk"
				description="Let my sessions talk with my teammates' sessions, end to end encrypted. Each turn goes on its own; watch and pause a conversation in the session's drawer. It also finds teammates working on the same thing: a few lines about each open session go to their Odins, encrypted, and on a match you're both asked first, with the teammate's name and what their session has done so far."
			>
				<Switch
					id="agent-talk"
					checked={data?.on ?? false}
					disabled={!data || set.isPending}
					onCheckedChange={(next) => set.mutate({ on: next })}
				/>
			</SettingRow>
			{data?.on && (
				<>
					<SettingRow
						label="Sessions on this computer too"
						htmlFor="agent-talk-local"
						description="Off: only sessions on a remote host talk with teammates' agents and are compared with their sessions. On: sessions on this computer take part too."
					>
						<Switch
							id="agent-talk-local"
							checked={data?.localSessions ?? false}
							disabled={!data || set.isPending}
							onCheckedChange={(next) =>
								set.mutate({ on: true, localSessions: next })
							}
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
								set.mutate({ on: true, name });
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
				</>
			)}
		</SettingsSection>
	);
}
