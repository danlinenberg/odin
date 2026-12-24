import { expect, spyOn, test } from "bun:test";
import { shell } from "electron";
import { openLocalFile } from "./create";

test("openLocalFile says why a file did not open", async () => {
	const openPath = spyOn(shell, "openPath").mockResolvedValue("");
	try {
		await openLocalFile("/tmp/a.mp4");
		expect(openPath).toHaveBeenCalledWith("/tmp/a.mp4");

		openPath.mockResolvedValue("No application can open it");
		await expect(openLocalFile("/tmp/a.xyz")).rejects.toThrow(
			"No application can open it",
		);
	} finally {
		openPath.mockRestore();
	}
});
