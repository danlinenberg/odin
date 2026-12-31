import { Button } from "@odin/ui/button";
import { Input } from "@odin/ui/input";
import { toast } from "@odin/ui/sonner";
import { useState } from "react";
import { LuCopy, LuLoaderCircle } from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { SettingRow } from "../../components/SettingsPage";

/** The link is for a tab that never came up; on Windows the page always shows a code to paste. */
export function ClaudeHostSignIn() {
	const { data: prompt, refetch } =
		electronTrpc.remoteHost.claudeSignIn.useQuery(undefined, {
			refetchInterval: 1000,
		});
	const [code, setCode] = useState("");
	const send = electronTrpc.remoteHost.submitClaudeCode.useMutation({
		onSuccess: () => {
			setCode("");
			void refetch();
		},
		onError: (error) => toast.error(error.message),
	});
	if (!prompt) return null;

	return (
		<SettingRow
			label="Sign in to Claude for the host"
			stacked
			description={
				<span className="select-text cursor-text">
					Odin opened Claude's sign-in page in your browser. Approve there. If
					the page shows a code, paste it here.
					<span className="mt-2 flex items-start gap-2">
						<span className="min-w-0 break-all font-mono text-xs">
							{prompt.url}
						</span>
						<Button
							size="sm"
							variant="outline"
							className="shrink-0"
							onClick={() =>
								navigator.clipboard
									.writeText(prompt.url)
									.then(() => toast.success("Link copied."))
							}
						>
							<LuCopy className="size-3.5" />
							Copy
						</Button>
					</span>
				</span>
			}
		>
			{send.isSuccess && !prompt.awaitingCode ? (
				<span className="flex items-center gap-2 text-sm text-muted-foreground">
					<LuLoaderCircle className="size-3.5 animate-spin" />
					Checking the code...
				</span>
			) : (
				<form
					className="flex gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						if (code.trim()) send.mutate({ code });
					}}
				>
					<Input
						value={code}
						onChange={(event) => setCode(event.target.value)}
						placeholder="Paste the code from the Claude page"
						aria-label="Paste the code from the Claude page"
						className="font-mono"
					/>
					<Button
						type="submit"
						size="sm"
						disabled={!code.trim() || !prompt.awaitingCode || send.isPending}
					>
						Submit
					</Button>
				</form>
			)}
		</SettingRow>
	);
}
