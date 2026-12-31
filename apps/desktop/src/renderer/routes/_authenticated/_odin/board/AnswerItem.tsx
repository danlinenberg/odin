import { toast } from "@odin/ui/sonner";
import { Fragment, useRef, useState } from "react";
import { SelectionContextMenu } from "renderer/components/MarkdownRenderer/components/SelectionContextMenu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { openUrl, startSignIn } from "renderer/stores/in-app-browser";
import { useTabsStore } from "renderer/stores/tabs/store";
import { useAttachments } from "../components/TaskBox";
import {
	ALLOW_ONCE_REPLY,
	isAllowOnceItem,
	isAnswerItem,
	isApprovalItem,
	isDoneItem,
	isYouOnly,
	itemOptions,
	SIGNED_IN_REPLY,
	signInUrl,
} from "./action-items";
import { linkKind, linkLabel } from "./brief";
import { inLine } from "./host-delivery";
import { isMoving } from "./moving-home";
import { PrLinkChips } from "./PrChips";
import { phoneReply } from "./phone-resume";

/** The model writes markdown: show `code` and **bold** as such, not as raw
 *  backticks and asterisks. Anything else stays plain text. */
// `code`, **bold**, [text](url) and bare URLs - the markdown the brief's model
// and the agent's ACTION ITEMS actually write.
const INLINE =
	/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s<>()[\]]*[^\s<>()[\].,;:!?'"])/;

export function Inline({ text }: { text: string }) {
	return text.split(INLINE).map((part, i) => {
		const md = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
		const url = md?.[2] ?? (/^https?:\/\//.test(part) ? part : null);
		if (url)
			return (
				// biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder
				<Fragment key={i}>
					<button
						type="button"
						title={url}
						data-href={url}
						onClick={() => openUrl(url)}
						className="text-link hover:underline"
					>
						{md?.[1] ?? linkLabel(url)}
					</button>
					{linkKind(url) === "pr" && <PrLinkChips url={url} />}
				</Fragment>
			);
		if (part.startsWith("`") && part.length > 2)
			return (
				<code
					// biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder
					key={i}
					className="rounded bg-secondary px-1 py-px font-mono text-[12px] text-foreground"
				>
					{part.slice(1, -1)}
				</code>
			);
		if (part.startsWith("**") && part.length > 4)
			return (
				// biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder
				<strong key={i} className="font-semibold text-foreground">
					{part.slice(2, -2)}
				</strong>
			);
		return part;
	});
}

/**
 * Sends a line to a session from outside its chat: an ended one resumes with it, a
 * running remote one gets it once Claude is back, a running one has it typed in.
 * The files it names are copied to a remote session's host first. One at a time
 * a session: a second line typed before the first one's Enter joins it.
 */
export function useSendToSession() {
	const write = electronTrpc.terminal.write.useMutation();
	const toHost = electronTrpc.remoteHost.filesToHost.useMutation();
	return async (paneId: string, message: string) => {
		// A line of its own up to here: in the pane's, this waited for a delivery
		// that can itself wait half an hour for the host.
		const typeIt = await inLine(`send:${paneId}`, async () => {
			const host = useTabsStore.getState().panes[paneId]?.odinRemote;
			// One on its way to this computer reads the files here.
			const { text } =
				host && !isMoving(paneId)
					? await toHost.mutateAsync({ text: message, paths: [], host })
					: { text: message };
			return phoneReply(paneId, text) === "live" ? text : null;
		});
		if (typeIt === null) return;
		await inLine(paneId, async () => {
			// Loaded on use: the chat view's module sets up stores this has no need
			// of, and the brief is imported far more widely.
			const { typeIntoClaude } = await import("./ChatView");
			await typeIntoClaude(write.mutateAsync, paneId, typeIt);
		});
	};
}

/**
 * One action item with what answers it, as in the session's Action items
 * card: Approve, Done for a "tell me when", a button per choice for a
 * question, Do it for the rest, no button for "(you only)". Every item also
 * has a reply box, to answer it in your own words.
 */
export function AnswerItem({
	paneId,
	item,
	number,
	onSent,
}: {
	paneId: string;
	item: string;
	number: number;
	onSent?: () => void;
}) {
	const send = useSendToSession();
	const [sent, setSent] = useState(false);
	const [answer, setAnswer] = useState("");
	const textRef = useRef<HTMLParagraphElement>(null);
	const { text, options } = itemOptions(item);
	const signIn = signInUrl(item);
	const asks = isAnswerItem(item) || options.length > 0;
	// No button beside the reply box: a plain question, or a "(you only)" item.
	const bare =
		!signIn &&
		!isApprovalItem(item) &&
		!isDoneItem(item) &&
		!options.length &&
		(asks || (isYouOnly(item) && !isAllowOnceItem(item)));
	const reply = (message: string) => {
		setSent(true);
		send(paneId, message)
			.then(() => {
				toast.success("Sent to the session");
				onSent?.();
			})
			.catch((error) => {
				setSent(false);
				toast.error("Couldn't send it", {
					description: error instanceof Error ? error.message : String(error),
				});
			});
	};
	const answerWith = (said: string) =>
		reply(`Action item ${number} (${item}): ${said}`);
	const openSignIn = () => {
		if (signIn) startSignIn(signIn, () => answerWith(SIGNED_IN_REPLY));
	};
	const box = useAttachments({
		value: answer,
		onChange: setAnswer,
		onSubmit: () => {
			if (answer.trim()) answerWith(answer.trim());
		},
	});
	return (
		<li className="flex flex-col gap-1.5 rounded-lg border border-attention/35 bg-attention/[0.07] px-3 py-2">
			<SelectionContextMenu selectAllContainerRef={textRef}>
				<p
					ref={textRef}
					className="flex items-baseline gap-2 select-text cursor-text leading-snug"
				>
					<span className="font-semibold text-attention-ink">{number}.</span>
					<span
						className="min-w-0 break-words"
						// Its link opens the sign-in too: your own browser's is no use to the session.
						onClickCapture={(event) => {
							if (!signIn || !(event.target as Element).closest("button"))
								return;
							event.stopPropagation();
							openSignIn();
						}}
					>
						<Inline text={text} />
					</span>
				</p>
			</SelectionContextMenu>
			{sent ? (
				<p className="pl-5 text-[12px] text-muted-foreground">Sent.</p>
			) : (
				<div className="flex flex-wrap items-center gap-1.5 pl-5">
					{signIn ? (
						<button type="button" className={ITEM_BUTTON} onClick={openSignIn}>
							Sign in
						</button>
					) : isApprovalItem(item) ? (
						<button
							type="button"
							className={ITEM_BUTTON}
							onClick={() =>
								reply(`Approved - go ahead with action item ${number}: ${item}`)
							}
						>
							Approve
						</button>
					) : isDoneItem(item) ? (
						<button
							type="button"
							className={ITEM_BUTTON}
							onClick={() => answerWith("Done")}
						>
							Done
						</button>
					) : asks ? (
						options.map((option) => (
							<button
								key={option}
								type="button"
								className={`${ITEM_BUTTON} max-w-full break-words text-left`}
								onClick={() => answerWith(option)}
							>
								{option}
							</button>
						))
					) : isAllowOnceItem(item) ? (
						<button
							type="button"
							className={ITEM_BUTTON}
							onClick={() => answerWith(ALLOW_ONCE_REPLY)}
						>
							Allow once
						</button>
					) : isYouOnly(item) ? null : (
						<button
							type="button"
							className={ITEM_BUTTON}
							onClick={() => reply(`Do action item ${number} for me: ${item}`)}
						>
							Do it
						</button>
					)}
					<form
						className="flex min-w-[200px] flex-1 items-center gap-1.5"
						onSubmit={(event) => {
							event.preventDefault();
							box.submit();
						}}
						onDragOver={(event) => {
							if (event.dataTransfer.types.includes("Files"))
								event.preventDefault();
						}}
						onDrop={(event) => box.attach(event.dataTransfer.files, event)}
						onPaste={(event) => box.attach(event.clipboardData.files, event)}
					>
						<input
							value={box.text}
							onChange={(event) => box.change(event.target.value)}
							placeholder={bare ? "Your answer" : "Or type your own"}
							className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-0.5 text-[13px]"
						/>
						<button
							type="submit"
							disabled={!answer.trim() && !box.saving}
							className={ITEM_BUTTON}
						>
							Send
						</button>
					</form>
					{box.chips}
				</div>
			)}
		</li>
	);
}

const ITEM_BUTTON =
	"shrink-0 rounded-md border border-attention/40 px-2 py-0.5 text-[12px] font-medium text-attention-ink hover:bg-attention/15 disabled:opacity-50";
