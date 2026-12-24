// Throwaway: runs in CI's windows job in place of the smoke test.
import { spawnSync } from "node:child_process";

if (process.platform !== "win32") process.exit(0);
const r = spawnSync(
	"pwsh",
	["-NoProfile", "-File", "scripts/win-ssh/run.ps1"],
	{ stdio: "inherit" },
);
console.log("RESULT exit", r.status);
process.exit(1); // CI keeps the screenshots only of a failed run.
