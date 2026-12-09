import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "vitest";
import { avatarTurn, UserAvatar } from "./UserAvatar";

function drawn(name: string, avatarUrl: string | null = null) {
  const { container } = render(<UserAvatar user={{ display_name: name, avatar_url: avatarUrl }} className="mini-avatar" />);
  return container.querySelector("span") as HTMLElement;
}

const turnOf = (node: HTMLElement) => node.style.getPropertyValue("--avatar-turn");

test("an initials avatar turns its iris by an amount that belongs to that person", () => {
  const jane = drawn("Jane Smith");
  expect(jane).toHaveTextContent("JS");
  expect(jane).toHaveClass("avatar-initials");
  expect(turnOf(jane)).toBe(`${avatarTurn("Jane Smith")}deg`);
});

test("the same person gets the same iris everywhere, however the name is typed", () => {
  expect(turnOf(drawn("Jane Smith"))).toBe(turnOf(drawn("Jane Smith")));
  expect(avatarTurn("  jane   SMITH ")).toBe(avatarTurn("Jane Smith"));
});

test("different people get visibly different irises", () => {
  const names = ["Jane Smith", "Josh Lee", "Maria Ortiz", "Sam Okafor", "Priya Natarajan", "Li Wei"];
  const turns = names.map(avatarTurn);
  expect(new Set(turns).size).toBe(names.length);
});

test("every turn is a whole step within one blade, since the iris repeats every 72 degrees", () => {
  for (const name of ["", "A", "Jane Smith", "Zoë Müller-Štěpánek", "山田 太郎"]) {
    const turn = avatarTurn(name);
    expect(Number.isInteger(turn)).toBe(true);
    expect(turn).toBeGreaterThanOrEqual(0);
    expect(turn).toBeLessThan(72);
  }
});

test("a photo avatar has no iris to turn", () => {
  const photo = drawn("Jane Smith", "data:image/png;base64,AAAA");
  expect(photo).toHaveClass("avatar-image");
  expect(turnOf(photo)).toBe("");
});

test("a person's iris stays where it was from one release to the next", () => {
  // Pinned on purpose: changing the arithmetic would reshuffle everyone's avatar.
  expect(avatarTurn("Jane Smith")).toBe(14);
  expect(avatarTurn("Josh Lee")).toBe(67);
  expect(avatarTurn("Sam Okafor")).toBe(0);
  expect(avatarTurn("")).toBe(61);
});

test("a photo that fails to load falls back to the initials and their iris", () => {
  const { container } = render(
    <UserAvatar user={{ display_name: "Josh Lee", avatar_url: "https://example.test/missing.png" }} className="avatar" />,
  );
  fireEvent.error(container.querySelector("img") as HTMLImageElement);
  const fallback = container.querySelector("span") as HTMLElement;
  expect(fallback).toHaveClass("avatar-initials");
  expect(fallback).toHaveTextContent("JL");
  expect(turnOf(fallback)).toBe("67deg");
  expect(container.querySelector("img")).toBeNull();
});
