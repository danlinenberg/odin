import { Button } from "@odin/ui/button";
import { Input } from "@odin/ui/input";
import { toast } from "@odin/ui/sonner";
import { useState } from "react";
import { CrowIcon } from "./CrowIcon";

/**
 * A session asked for a secret (action=secret): you paste its value here and
 * `give` hands it to Odin's main process for that session only. The value never
 * goes back to the session that asked; its answer is "given" or "declined".
 */
export function askSecret(
	title: string,
	name: string,
	why: string,
	give: (value: string) => Promise<unknown>,
	waitMs: number,
): Promise<"given" | "declined"> {
	return new Promise((resolve) => {
		let answered = false;
		const answer = (given: boolean) => {
			if (answered) return;
			answered = true;
			resolve(given ? "given" : "declined");
		};
		const id = toast.custom(
			() => (
				<SecretToast
					title={title}
					name={name}
					why={why}
					give={give}
					onDone={(given) => {
						answer(given);
						toast.dismiss(id);
					}}
				/>
			),
			{
				duration: waitMs,
				// A small downward drag swipes a toast away, which counted as "Don't give".
				dismissible: false,
				onDismiss: () => answer(false),
				onAutoClose: () => answer(false),
			},
		);
		setTimeout(() => answer(false), waitMs + 1_000);
	});
}

function SecretToast({
	title,
	name,
	why,
	give,
	onDone,
}: {
	title: string;
	name: string;
	why: string;
	give: (value: string) => Promise<unknown>;
	onDone: (given: boolean) => void;
}) {
	const [value, setValue] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	return (
		<form
			className="w-[356px] rounded-md border border-violet-400/70 bg-popover p-4 text-popover-foreground shadow-lg shadow-violet-500/25 ring-1 ring-violet-500/40"
			onSubmit={(event) => {
				event.preventDefault();
				setBusy(true);
				give(value).then(
					() => onDone(true),
					(err: unknown) => {
						setBusy(false);
						setError(err instanceof Error ? err.message : String(err));
					},
				);
			}}
		>
			<div className="flex items-start gap-2">
				<CrowIcon className="size-5 shrink-0" />
				<div className="min-w-0">
					<p className="text-sm font-semibold">
						{title} needs the secret <code>{name}</code>
					</p>
					{why && <p className="mt-1 text-sm">{why}</p>}
					<p className="mt-1 text-xs opacity-70">
						Only this session's commands get it. The session never sees the
						value, and Odin forgets it when Odin quits.
					</p>
				</div>
			</div>
			<Input
				aria-label={`Value of ${name}`}
				type="password"
				autoComplete="off"
				autoFocus
				value={value}
				onChange={(event) => setValue(event.target.value)}
				className="mt-3 h-8 text-xs"
			/>
			{error && (
				<p className="mt-1 cursor-text select-text text-xs text-destructive">
					{error}
				</p>
			)}
			<div className="mt-3 flex justify-end gap-2">
				<Button
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onDone(false)}
				>
					Don't give
				</Button>
				<Button type="submit" size="sm" disabled={!value || busy}>
					Give to session
				</Button>
			</div>
		</form>
	);
}
