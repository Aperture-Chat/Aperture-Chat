import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { BootstrapData, ModelConfig, User } from "../lib/types";
import { AdminConsole, type AdminConsoleApi } from "./AdminConsole";

function renderAdmin(adminApi: AdminConsoleApi, change: (data: BootstrapData) => void = () => {}) {
  const initial = structuredClone(sampleData) as BootstrapData;
  change(initial);
  function Harness() {
    const [data, setData] = useState(initial);
    return <AdminConsole data={data} onDataChange={setData} adminApi={adminApi} />;
  }
  render(<Harness />);
}

function selectTab(name: string) {
  const tab = screen.getAllByRole("tab", { name })[0];
  fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
  fireEvent.click(tab);
}

const row = (name: string) => screen.getByLabelText(`Role for ${name}`).closest("tr")!;
const press = (name: string | RegExp, scope: HTMLElement = document.body) =>
  fireEvent.click(within(scope).getByRole("button", { name }));
const openMenu = (person: string) => press(`More for ${person}`);
const menuItem = (name: string | RegExp) => screen.getByRole("menuitem", { name });

const people = (change: (user: User) => User) => (data: BootstrapData) => {
  data.users = data.users.map(change);
  data.visibleUsers = data.visibleUsers.map(change);
};
const passwordPerson = people((user) => (user.id === "user-jane" ? { ...user, auth_method: "local" } : user));

const accounts = (twoStep: boolean | null) =>
  vi.fn(async () =>
    (structuredClone(sampleData) as BootstrapData).visibleUsers.map((user) => ({ ...user, two_step_verification: twoStep })),
  );

test("the list says who has two-step verification", async () => {
  renderAdmin({ listUsers: accounts(true) }, passwordPerson);
  expect(await within(row("Jane Smith")).findByText("Two-step on")).toBeInTheDocument();
});

test("the list says who has not set two-step up, unless their firm sign-in handles it", async () => {
  renderAdmin({ listUsers: accounts(false) }, passwordPerson);
  expect(await within(row("Jane Smith")).findByText("Two-step not set up")).toBeInTheDocument();
  const sso = (structuredClone(sampleData) as BootstrapData).visibleUsers.find(
    (user) => user.auth_method !== "local" && user.role !== "PLATFORM_OWNER" && user.id !== "user-jane",
  )!;
  expect(within(row(sso.display_name)).queryByText(/two-step/i)).not.toBeInTheDocument();
});

test("a lost authenticator is reset after a question, and the list follows", async () => {
  const resetUserTwoStep = vi.fn(async () => {});
  renderAdmin({ listUsers: accounts(true), resetUserTwoStep }, passwordPerson);
  await within(row("Jane Smith")).findByText("Two-step on");

  openMenu("Jane Smith");
  fireEvent.click(menuItem("Reset two-step verification"));
  const question = screen.getByRole("dialog", { name: "Reset two-step verification for Jane Smith?" });
  expect(question).toHaveTextContent(/signed out/);
  press("Cancel", question);
  expect(resetUserTwoStep).not.toHaveBeenCalled();

  openMenu("Jane Smith");
  fireEvent.click(menuItem("Reset two-step verification"));
  press("Reset", screen.getByRole("dialog"));
  expect(await within(row("Jane Smith")).findByText("Two-step not set up")).toBeInTheDocument();
  expect(resetUserTwoStep).toHaveBeenCalledExactlyOnceWith("user-admin", "user-jane", expect.any(Object));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

test("a refused reset stays on screen and changes nothing", async () => {
  const resetUserTwoStep = vi.fn(async () => { throw new Error("MFA reset is temporarily unavailable."); });
  renderAdmin({ listUsers: accounts(true), resetUserTwoStep }, passwordPerson);
  await within(row("Jane Smith")).findByText("Two-step on");
  openMenu("Jane Smith");
  fireEvent.click(menuItem("Reset two-step verification"));
  press("Reset", screen.getByRole("dialog"));
  expect(await screen.findByRole("alert")).toHaveTextContent("temporarily unavailable");
  expect(within(row("Jane Smith")).getByText("Two-step on")).toBeInTheDocument();
});

test("there is nothing to reset for someone without two-step verification", async () => {
  renderAdmin({ listUsers: accounts(false), resetUserTwoStep: vi.fn() }, passwordPerson);
  await within(row("Jane Smith")).findByText("Two-step not set up");
  openMenu("Jane Smith");
  expect(menuItem(/Reset two-step verification/)).toBeDisabled();
});

test("signing someone out everywhere asks first", async () => {
  const signOutUser = vi.fn(async () => {});
  renderAdmin({ signOutUser });
  openMenu("Jane Smith");
  fireEvent.click(menuItem("Sign out everywhere"));
  const question = screen.getByRole("dialog", { name: "Sign Jane Smith out everywhere?" });
  press("Sign out", question);
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(signOutUser).toHaveBeenCalledExactlyOnceWith("user-admin", "user-jane", expect.any(Object));
});

test("an administrator has no such menu for another administrator", () => {
  renderAdmin({ signOutUser: vi.fn(), resetUserTwoStep: vi.fn() }, people((user) =>
    user.id === "user-jane" ? { ...user, role: "TENANT_ADMIN" } : user));
  expect(screen.queryByRole("button", { name: "More for Jane Smith" })).not.toBeInTheDocument();
});

test("focus returns to the person's menu when the question is dismissed", () => {
  renderAdmin({ signOutUser: vi.fn() });
  openMenu("Jane Smith");
  fireEvent.click(menuItem("Sign out everywhere"));
  press("Cancel", screen.getByRole("dialog"));
  expect(screen.getByRole("button", { name: "More for Jane Smith" })).toHaveFocus();
});

test("people are found by name or by email", () => {
  renderAdmin({});
  const search = screen.getByRole("searchbox", { name: "Search people by name or email" });
  fireEvent.change(search, { target: { value: "  jane " } });
  expect(row("Jane Smith")).toBeInTheDocument();
  expect(screen.getAllByLabelText(/^Role for /)).toHaveLength(1);

  fireEvent.change(search, { target: { value: "JANE.SMITH@" } });
  expect(screen.getAllByLabelText(/^Role for /)).toHaveLength(1);

  fireEvent.change(search, { target: { value: "nobody-by-this-name" } });
  expect(screen.queryAllByLabelText(/^Role for /)).toHaveLength(0);
  expect(screen.getByText(/Nobody matches/)).toBeInTheDocument();
  press("Clear search");
  expect(screen.getAllByLabelText(/^Role for /).length).toBeGreaterThan(1);
});

test("a person hidden by the search is not deactivated with the selected ones", () => {
  renderAdmin({ updateUser: vi.fn(async () => {}) });
  const boxes = screen.getAllByLabelText(/^Select /).filter((box) => !(box as HTMLInputElement).disabled);
  expect(boxes.length).toBeGreaterThan(1);
  for (const box of boxes) fireEvent.click(box);
  fireEvent.change(screen.getByRole("searchbox", { name: /Search people/ }), { target: { value: "jane" } });
  press("Deactivate");
  expect(screen.getByRole("dialog", { name: "Deactivate Jane Smith?" })).toBeInTheDocument();
});

test("last active is a time, and an old record without one says so", () => {
  renderAdmin({}, people((user) =>
    user.id === "user-jane" ? { ...user, last_active: "Now" } : { ...user, last_active: new Date(2025, 2, 4).toISOString() }));
  expect(row("Jane Smith")).toHaveTextContent("Not recorded");
  expect(screen.getAllByText("Mar 4, 2025").length).toBeGreaterThan(0);
});

test("requiring two-step verification says what happens, then uses the setting just read", async () => {
  let policy = { required: false, generation: 4 };
  const getTwoStepPolicy = vi.fn(async () => policy);
  const setTwoStepPolicy = vi.fn(async (_actor: string, required: boolean) => (policy = { required, generation: 5 }));
  renderAdmin({ getTwoStepPolicy, setTwoStepPolicy });
  selectTab("Policies");
  const toggle = await screen.findByRole("switch", { name: "Require two-step verification" });
  expect(toggle).toHaveAttribute("aria-checked", "false");

  fireEvent.click(toggle);
  const question = screen.getByRole("dialog", { name: "Require two-step verification?" });
  expect(question).toHaveTextContent(/including you/);
  expect(question).toHaveTextContent(/authenticator app/);
  expect(setTwoStepPolicy).not.toHaveBeenCalled();
  press("Require it", question);
  await waitFor(() =>
    expect(screen.getByRole("switch", { name: "Require two-step verification" })).toHaveAttribute("aria-checked", "true"));
  expect(setTwoStepPolicy).toHaveBeenCalledExactlyOnceWith("user-admin", true, 4, expect.any(Object));
});

test("a two-step setting someone else just changed is read again, not overwritten", async () => {
  let policy = { required: false, generation: 4 };
  const getTwoStepPolicy = vi.fn(async () => policy);
  const setTwoStepPolicy = vi.fn(async () => {
    policy = { required: true, generation: 5 };
    throw new Error("The tenant MFA policy changed.");
  });
  renderAdmin({ getTwoStepPolicy, setTwoStepPolicy });
  selectTab("Policies");
  fireEvent.click(await screen.findByRole("switch", { name: "Require two-step verification" }));
  press("Require it", screen.getByRole("dialog"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/Someone else changed this.* now on/);
  await waitFor(() =>
    expect(screen.getByRole("switch", { name: "Require two-step verification" })).toHaveAttribute("aria-checked", "true"));
});

test("a refused change of the two-step setting gives the server's own reason", async () => {
  renderAdmin({
    getTwoStepPolicy: vi.fn(async () => ({ required: false, generation: 4 })),
    setTwoStepPolicy: vi.fn(async () => { throw new Error("Set up an authenticator for yourself first."); }),
  });
  selectTab("Policies");
  // Still being read is not the same as could not be read.
  expect(screen.queryByText(/couldn't be loaded/i)).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("switch", { name: "Require two-step verification" }));
  press("Require it", screen.getByRole("dialog"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Set up an authenticator for yourself first.");
});

test("a two-step setting that cannot be read offers no switch to flip", async () => {
  renderAdmin({
    getTwoStepPolicy: vi.fn(async () => { throw new Error("MFA policy is temporarily unavailable."); }),
    setTwoStepPolicy: vi.fn(),
  });
  selectTab("Policies");
  expect(await screen.findByText(/Couldn't load this setting/i)).toBeInTheDocument();
  expect(screen.queryByRole("switch", { name: "Require two-step verification" })).not.toBeInTheDocument();
});

test("a model turned on again shows the groups the server gave it back to", async () => {
  const start = structuredClone(sampleData) as BootstrapData;
  const model = start.models.find((item) => item.platform_enabled)!;
  const [first, second] = start.groups;
  const updateModelAccess = vi.fn(
    async (_actor: string, id: string, patch: { group_ids: string[]; restore_previous_groups?: boolean }) =>
      ({
        ...model,
        id,
        // Another workspace has this model too; that is not this console's business.
        group_ids: [
          "group-of-another-workspace",
          ...(patch.restore_previous_groups ? [first.id, second.id] : patch.group_ids),
        ],
      }) as ModelConfig,
  );
  renderAdmin({ updateModelAccess }, (data) => {
    data.models = data.models.map((item) => (item.id === model.id ? { ...item, group_ids: [first.id, second.id] } : item));
  });
  selectTab("Model Access");
  const toggle = await screen.findByRole("switch", { name: `Enable ${model.name} for users` });
  const cell = toggle.closest("td")!;
  expect(cell).toHaveTextContent("Visible to 2 groups");

  await act(async () => { fireEvent.click(toggle); });
  expect(cell).toHaveTextContent("Hidden from users");
  await act(async () => { fireEvent.click(toggle); });
  expect(cell).toHaveTextContent("Visible to 2 groups");
  expect(screen.getByText(new RegExp(`${first.name}, ${second.name}`))).toBeInTheDocument();
});

test.each([
  ["down when there is room below it", 170, false],
  ["up near the bottom of the window", window.innerHeight - 50, true],
])("the more menu opens %s", (_words, top, up) => {
  renderAdmin({ signOutUser: vi.fn() });
  const more = screen.getByRole("button", { name: "More for Jane Smith" });
  vi.spyOn(more, "getBoundingClientRect").mockReturnValue({ top, bottom: top + 30 } as DOMRect);
  fireEvent.click(more);
  expect(screen.getByRole("menu", { name: "More for Jane Smith" }).classList.contains("is-up")).toBe(up);
});
