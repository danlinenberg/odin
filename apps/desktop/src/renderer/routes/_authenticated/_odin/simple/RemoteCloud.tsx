import { cn } from "@odin/ui/utils";
// biome-ignore lint/style/noRestrictedImports: the Bootstrap cloud is Odin's remote-session icon
import { BsCloud } from "react-icons/bs";
import { LuCloud } from "react-icons/lu";

/** Simple mode's remote mark: the board's Bootstrap cloud in Odin Grey, lucide's in the other themes. */
export const RemoteCloud = ({ className }: { className?: string }) => (
	<>
		<BsCloud aria-hidden className={cn(className, "hidden grey:block")} />
		<LuCloud aria-hidden className={cn(className, "grey:hidden")} />
	</>
);
