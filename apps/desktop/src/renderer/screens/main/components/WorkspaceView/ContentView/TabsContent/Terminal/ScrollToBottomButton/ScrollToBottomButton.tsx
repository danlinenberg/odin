import { Tooltip, TooltipContent, TooltipTrigger } from "@odin/ui/tooltip";
import { cn } from "@odin/ui/utils";
import type { Terminal } from "@xterm/xterm";
import { useCallback, useEffect, useState } from "react";
import { LuArrowDown } from "react-icons/lu";
import { useHotkeyDisplay } from "renderer/hotkeys";
import { scrollToBottom } from "../utils";

interface ScrollToBottomButtonProps {
	terminal: Terminal | null;
}

export function ScrollToBottomButton({ terminal }: ScrollToBottomButtonProps) {
	const [isVisible, setIsVisible] = useState(false);
	const shortcutText = useHotkeyDisplay("SCROLL_TO_BOTTOM").text;

	const checkScrollPosition = useCallback(() => {
		if (!terminal) return;
		const buffer = terminal.buffer.active;
		const isAtBottom = buffer.viewportY >= buffer.baseY;
		setIsVisible(!isAtBottom);
	}, [terminal]);

	useEffect(() => {
		if (!terminal) return;

		checkScrollPosition();

		const writeDisposable = terminal.onWriteParsed(checkScrollPosition);
		const scrollDisposable = terminal.onScroll(checkScrollPosition);

		return () => {
			writeDisposable.dispose();
			scrollDisposable.dispose();
		};
	}, [terminal, checkScrollPosition]);

	const handleClick = () => {
		if (terminal) {
			scrollToBottom(terminal);
		}
	};

	return (
		<ScrollToBottomPill
			visible={isVisible}
			shortcut={shortcutText}
			onClick={handleClick}
		/>
	);
}

/** The round arrow itself: the terminal's and the Chat view's are this one. */
export function ScrollToBottomPill({
	visible,
	shortcut,
	onClick,
}: {
	visible: boolean;
	shortcut: string;
	onClick: () => void;
}) {
	return (
		<div
			className={cn(
				"absolute bottom-4 left-1/2 z-10 -translate-x-1/2 transition-all duration-200",
				visible
					? "translate-y-0 opacity-100"
					: "pointer-events-none translate-y-2 opacity-0",
			)}
		>
			<Tooltip delayDuration={500}>
				<TooltipTrigger asChild>
					<button
						type="button"
						onClick={onClick}
						// Faded out, it is not there for the keyboard either.
						tabIndex={visible ? 0 : -1}
						aria-label="Scroll to bottom"
						className="flex size-8 items-center justify-center rounded-full border border-border bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
					>
						<LuArrowDown className="size-4" />
					</button>
				</TooltipTrigger>
				<TooltipContent side="left">
					Scroll to bottom{shortcut !== "Unassigned" && ` (${shortcut})`}
				</TooltipContent>
			</Tooltip>
		</div>
	);
}
