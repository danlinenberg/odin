import { cn } from "@odin/ui/utils";
import { electronTrpc } from "renderer/lib/electron-trpc";

/** A person's Slack photo, their initial under it when there is none or it doesn't load. */
export function Face({
	name,
	photo,
	className,
}: {
	name: string;
	photo?: string;
	className?: string;
}) {
	return (
		<span
			aria-hidden
			className={cn(
				"relative inline-flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-full bg-foreground/15 align-middle text-[10px] font-semibold leading-none text-foreground",
				className,
			)}
		>
			{name.slice(0, 1).toUpperCase()}
			{photo && (
				<img
					key={photo}
					src={photo}
					alt=""
					referrerPolicy="no-referrer"
					onError={(e) => {
						e.currentTarget.hidden = true;
					}}
					className="absolute inset-0 size-full object-cover"
				/>
			)}
		</span>
	);
}

/**
 * The photos of the teammates a conversation names ("Alex", or "Alex and
 * Riley" for a group), before that name. Nothing for one without a photo, nor
 * for `except`, whose face is already beside it.
 */
export function TeammateFaces({
	name,
	except,
	className,
}: {
	name: string;
	except?: string;
	className?: string;
}) {
	const { data } = electronTrpc.agentTalk.settings.useQuery();
	const named = new Set(name.split(/, | and /));
	const people = new Map(
		data?.teammates
			.filter((t) => t.photo && t.name !== except && named.has(t.name))
			.map((t) => [t.name, t.photo]),
	);
	if (!people.size) return null;
	return (
		<span className="inline-flex shrink-0 -space-x-1">
			{[...people].map(([who, photo]) => (
				<Face key={who} name={who} photo={photo} className={className} />
			))}
		</span>
	);
}
