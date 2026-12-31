import { expect, test } from "bun:test";
import {
	myPhoto,
	personInText,
	personNamed,
	type Team,
	taskPerson,
} from "./task-person";

const person = (id: string, name: string, handle: string) => ({
	id,
	name,
	names: [name, handle],
	photo: `https://example.com/${id}.png`,
});
const team: Team = {
	me: "U1",
	workspace: "Acme Inc",
	people: [
		person("U1", "Alex Smith", "alex"),
		person("U2", "Riley Jones", "rjones"),
		person("U3", "Sam Lee", "sam.lee"),
		person("U4", "Sam Park", "spark"),
		person("U5", "Will Stone", "wstone"),
		person("U6", "Acme Support", "support"),
	],
	bots: [person("B1", "Helper", "helper")],
};
const named = (text: string) => personInText(team, text)?.id ?? null;

test("a task's text names a teammate by @name, full name or first name", () => {
	expect(named("reply to @rjones")).toBe("U2");
	expect(named("@Riley the deploy is stuck")).toBe("U2");
	expect(named("onboarding of riley jones")).toBe("U2");
	expect(named("ask Riley about the invoice")).toBe("U2");
	expect(named("Ask Riley about the invoice")).toBe("U2");
	expect(named("Riley's laptop")).toBe("U2");
	expect(named("Riley Jones and Will Stone")).toBe("U2");
	expect(named("Sam Park asked for access")).toBe("U4");
});

test("nobody is guessed", () => {
	expect(named("Will it work on Windows?")).toBeNull();
	expect(named("ask Sam")).toBeNull();
	expect(named("@sam look")).toBeNull();
	expect(named("a page for Acme")).toBeNull();
	expect(named("mail riley@example.com")).toBeNull();
	expect(named("ask Alex Smith")).toBeNull();
	expect(named("see https://example.com/@rjones")).toBeNull();
});

test("a row's person is matched by whole name only", async () => {
	expect(personNamed(team.people, "riley jones")?.id).toBe("U2");
	expect(personNamed(team.people, "Riley")).toBeNull();
	expect(
		await taskPerson({ person: "Riley Jones", texts: [] }, team, "p"),
	).toEqual({ name: "Riley Jones", photo: "https://example.com/U2.png" });
	// The title comes before the notes.
	expect(
		(
			await taskPerson(
				{ person: null, texts: ["ask Riley", "Sam Park said so"] },
				team,
				"p",
			)
		)?.name,
	).toBe("Riley Jones");
});

test("a bot has its picture on a task it sent, and is not found in a text", async () => {
	expect(await taskPerson({ person: "Helper", texts: [] }, team, "p")).toEqual({
		name: "Helper",
		photo: "https://example.com/B1.png",
	});
	expect(named("ask Helper about it")).toBeNull();
});

test("my own photo is the one in Slack", async () => {
	expect(await myPhoto(team)).toBe("https://example.com/U1.png");
});
