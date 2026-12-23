import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { BootstrapData } from "../lib/types";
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

const press = (name: string | RegExp, scope: HTMLElement = document.body) =>
  fireEvent.click(within(scope).getByRole("button", { name }));

test("deleting a person asks first and says what is erased and what is kept", async () => {
  const deleteUser = vi.fn(async () => {});
  renderAdmin({ deleteUser });

  press("Delete Jane Smith");
  const question = screen.getByRole("dialog", { name: "Delete Jane Smith's account?" });
  expect(question).toHaveTextContent(/cannot be undone/i);
  expect(question).toHaveTextContent(/chats/);
  expect(question).toHaveTextContent(/audit trail/i);
  press("Cancel", question);
  expect(deleteUser).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Role for Jane Smith")).toBeInTheDocument();

  press("Delete Jane Smith");
  press("Delete account", screen.getByRole("dialog"));
  await waitFor(() => expect(screen.queryByLabelText("Role for Jane Smith")).not.toBeInTheDocument());
  expect(deleteUser).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("a person can be deactivated instead of deleted from the same question", async () => {
  const deleteUser = vi.fn(async () => {});
  const updateUser = vi.fn(async () => {});
  renderAdmin({ deleteUser, updateUser });

  press("Delete Jane Smith");
  press("Deactivate instead", screen.getByRole("dialog"));

  expect(await screen.findByRole("button", { name: "Activate Jane Smith" })).toBeInTheDocument();
  expect(updateUser).toHaveBeenCalledWith("user-admin", "user-jane", { active: false }, expect.any(Object));
  expect(deleteUser).not.toHaveBeenCalled();
});

test("someone already deactivated is not offered deactivation again", () => {
  renderAdmin({ deleteUser: vi.fn(async () => {}), updateUser: vi.fn() }, (data) => {
    for (const list of [data.users, data.visibleUsers]) list.find((user) => user.id === "user-jane")!.active = false;
  });
  press("Delete Jane Smith");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Deactivate instead" })).not.toBeInTheDocument();
});

test("a legal hold is explained in the question, and the account stays", async () => {
  const held =
    "This person's chats are on legal hold (Riverside discovery), so the account cannot be deleted. Deactivate it instead: that stops them signing in and keeps the chats.";
  renderAdmin({ deleteUser: vi.fn(async () => { throw new Error(held); }), updateUser: vi.fn(async () => {}) });

  press("Delete Jane Smith");
  const question = screen.getByRole("dialog");
  press("Delete account", question);
  expect(await within(question).findByRole("alert")).toHaveTextContent(held);
  expect(within(question).getByRole("button", { name: "Deactivate instead" })).toBeEnabled();
  expect(screen.getByLabelText("Role for Jane Smith")).toBeInTheDocument();
});

test("deactivating asks first, and activating again does not", async () => {
  const updateUser = vi.fn(async () => {});
  renderAdmin({ updateUser });

  press("Deactivate Jane Smith");
  const question = screen.getByRole("dialog", { name: "Deactivate Jane Smith?" });
  expect(question).toHaveTextContent(/Nothing is deleted/);
  expect(updateUser).not.toHaveBeenCalled();
  press("Deactivate", question);

  fireEvent.click(await screen.findByRole("button", { name: "Activate Jane Smith" }));
  await waitFor(() => expect(updateUser).toHaveBeenLastCalledWith("user-admin", "user-jane", { active: true }, expect.any(Object)));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("a refused deactivation says why in the question", async () => {
  renderAdmin({ updateUser: vi.fn(async () => { throw new Error("Service unavailable."); }) });
  press("Deactivate Jane Smith");
  press("Deactivate", screen.getByRole("dialog"));
  expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent("Service unavailable.");
  expect(screen.getByRole("button", { name: "Deactivate Jane Smith" })).toBeInTheDocument();
});

test("deactivating several people names them before anything happens", async () => {
  const deactivateUser = vi.fn(async () => {});
  renderAdmin({ deactivateUser });
  fireEvent.click(screen.getByLabelText("Select Jane Smith"));
  fireEvent.click(screen.getByLabelText("Select Casey Doe"));
  press("Deactivate");

  const question = screen.getByRole("dialog", { name: "Deactivate 2 people?" });
  expect(question).toHaveTextContent("Jane Smith");
  expect(question).toHaveTextContent("Casey Doe");
  expect(deactivateUser).not.toHaveBeenCalled();
  press("Deactivate", question);
  await waitFor(() => expect(deactivateUser).toHaveBeenCalledTimes(2));
});

test("removing a group says how many people are in it and what is shared with it", async () => {
  const deleteGroup = vi.fn(async () => {});
  renderAdmin({ deleteGroup }, (data) => {
    data.visibleUsers.find((user) => user.id === "user-jane")!.group_ids = ["group-corporate"];
    data.visibleUsers.find((user) => user.id === "user-casey")!.group_ids = ["group-corporate"];
    data.promptTemplates[0] = { ...data.promptTemplates[0], name: "Closing checklist", group_ids: ["group-corporate"] };
    data.skillFiles[0] = { ...data.skillFiles[0], name: "Deal memo", group_ids: ["group-corporate", "group-litigation"] };
  });
  const model = sampleData.models.find((item) => item.platform_enabled && item.group_ids.includes("group-corporate"))!;
  selectTab("Groups");
  press("Remove Corporate");

  const question = screen.getByRole("dialog", { name: "Remove Corporate?" });
  expect(question).toHaveTextContent(/2 people/);
  expect(question).toHaveTextContent(model.name);
  expect(question).toHaveTextContent("Closing checklist");
  expect(question).toHaveTextContent("Deal memo");
  // They keep their session; only what the group gave them goes.
  expect(question).not.toHaveTextContent(/signed out/);
  expect(deleteGroup).not.toHaveBeenCalled();

  press("Remove group", question);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Remove Corporate" })).not.toBeInTheDocument());
  expect(deleteGroup).toHaveBeenCalledWith("user-admin", "group-corporate", expect.any(Object));
});

test("what only the removed group could use is named as being turned off, and nothing else is", () => {
  renderAdmin({ deleteGroup: vi.fn() }, (data) => {
    data.promptTemplates[0] = { ...data.promptTemplates[0], name: "Closing checklist", group_ids: ["group-corporate"] };
    data.skillFiles[0] = { ...data.skillFiles[0], name: "Deal memo", group_ids: ["group-corporate", "group-litigation"] };
    data.tools[0] = { ...data.tools[0], name: "Deal room", allowed_group_ids: ["group-corporate"] };
  });
  selectTab("Groups");
  press("Remove Corporate");
  const turnedOff = screen.getByText(/will be turned off until someone chooses who can use them/);
  expect(turnedOff).toHaveTextContent("Closing checklist");
  expect(turnedOff).toHaveTextContent("Deal room");
  expect(turnedOff).not.toHaveTextContent("Deal memo");
});

test("removing several groups counts each person once and turns off what only those groups shared", () => {
  renderAdmin({ deleteGroups: vi.fn() }, (data) => {
    data.visibleUsers.forEach((user) => { user.group_ids = []; });
    data.visibleUsers.find((user) => user.id === "user-jane")!.group_ids = ["group-corporate", "group-litigation"];
    data.skillFiles[0] = { ...data.skillFiles[0], name: "Deal memo", group_ids: ["group-corporate", "group-litigation"] };
  });
  selectTab("Groups");
  fireEvent.click(screen.getByLabelText("Select Corporate for removal"));
  fireEvent.click(screen.getByLabelText("Select Litigation for removal"));
  press("Remove selected");
  const question = screen.getByRole("dialog", { name: "Remove 2 groups?" });
  expect(question).toHaveTextContent(/1 person/);
  expect(question).toHaveTextContent("Corporate");
  expect(question).toHaveTextContent("Litigation");
  expect(screen.getByText(/will be turned off until/)).toHaveTextContent("Deal memo");
});

test("models and knowledge bases nobody else has are named as being without people", () => {
  renderAdmin({ deleteGroup: vi.fn() }, (data) => {
    const [first, second] = data.models.filter((model) => model.platform_enabled);
    data.models = [
      { ...first, name: "Only Corporate Model", group_ids: ["group-corporate"] },
      { ...second, name: "Shared Model", group_ids: ["group-corporate", "group-litigation"] },
    ];
    data.knowledgeBases = [
      { ...data.knowledgeBases[0], name: "Deal room", acl_group_ids: ["group-corporate"] },
      { ...data.knowledgeBases[1], name: "Shared forms", acl_group_ids: ["group-corporate", "group-litigation"] },
    ];
    data.promptTemplates = [];
    data.skillFiles = [];
  });
  selectTab("Groups");
  press("Remove Corporate");
  const left = screen.getByText(/won't be able to use .* until you assign another group/);
  expect(left).toHaveTextContent("Only Corporate Model");
  expect(left).toHaveTextContent("Deal room");
  expect(left).not.toHaveTextContent("Shared Model");
  expect(left).not.toHaveTextContent("Shared forms");
});

test("what the server turned off is named once the group is gone", async () => {
  renderAdmin({ deleteGroup: vi.fn(async () => ["Closing checklist", "Training capture"]) });
  selectTab("Groups");
  press("Remove Corporate");
  press("Remove group", screen.getByRole("dialog"));
  expect(await screen.findByText(/turned off: Closing checklist, Training capture/i)).toBeInTheDocument();
});

test("a refused group removal says why in the question and keeps the group", async () => {
  renderAdmin({ deleteGroup: vi.fn(async () => { throw new Error("A group member changed while the group was being deleted."); }) });
  selectTab("Groups");
  press("Remove Corporate");
  press("Remove group", screen.getByRole("dialog"));
  expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent(/A group member changed/);
  expect(screen.getByRole("button", { name: "Remove Corporate" })).toBeInTheDocument();
});

test("after a removal the keyboard stays in the section it was in", async () => {
  renderAdmin({ deleteUser: vi.fn(async () => {}) });
  const trigger = screen.getByRole("button", { name: "Delete Jane Smith" });
  trigger.focus();
  fireEvent.click(trigger);
  press("Delete account", screen.getByRole("dialog"));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.getByRole("tabpanel", { name: "Users" })).toHaveFocus();
});

test("deleting a response action asks first", async () => {
  const deleteToolConfig = vi.fn(async () => {});
  renderAdmin({ deleteToolConfig }, (data) => {
    data.tools[0] = { ...data.tools[0], id: "tool-stamp", name: "Stamp draft", type: "custom_script" };
  });
  selectTab("Connections");
  press("Delete Stamp draft");
  const question = screen.getByRole("dialog", { name: "Delete Stamp draft?" });
  expect(deleteToolConfig).not.toHaveBeenCalled();
  press("Delete response action", question);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Delete Stamp draft" })).not.toBeInTheDocument());
  expect(deleteToolConfig).toHaveBeenCalledOnce();
});

test("removing single sign-on asks first and says who is locked out", async () => {
  const deleteSsoConfig = vi.fn(async () => {});
  renderAdmin({ deleteSsoConfig });
  selectTab("SSO");
  const name = sampleData.ssoConfigs[0].name;
  press(`Remove ${name}`);
  const question = screen.getByRole("dialog", { name: `Remove ${name}?` });
  expect(question).toHaveTextContent(/cannot sign in/);
  expect(deleteSsoConfig).not.toHaveBeenCalled();
  press("Remove sign-in", question);
  await waitFor(() => expect(deleteSsoConfig).toHaveBeenCalledOnce());
});
