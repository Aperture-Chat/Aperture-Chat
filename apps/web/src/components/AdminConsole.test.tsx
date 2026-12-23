import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { AdminModelAccessRequestView, BootstrapData, Connector, Group, ModelConfig, SecurityAlert, User, UserPromptRecord } from "../lib/types";
import { AdminConsole, type AdminConsoleApi } from "./AdminConsole";
import type { ConnectorsPanelApi } from "./ConnectorsPanel";

vi.mock("@remotion/player", async () => {
  const React = await import("react");

  return {
    Player: ({ inputProps }: { inputProps?: { video?: { title?: string; audioSrc?: string } } }) =>
      React.createElement(
        "div",
        { "data-testid": "remotion-player", "data-audio-src": inputProps?.video?.audioSrc ?? "" },
        inputProps?.video?.title ?? "Remotion player",
      ),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
});

test("admin console creates users only after the admin API returns a persisted account", async () => {
  const createdUser: User = {
    id: "user-taylor",
    tenant_id: "tenant-example",
    email: "taylor.new@example.com",
    display_name: "Taylor New",
    role: "USER",
    group_ids: ["group-default-users"],
    active: true,
    last_active: "Never",
    auth_method: "sso",
  };
  const createDeferred = deferred<User>();
  const adminApi: AdminConsoleApi = {
    createUser: vi.fn(() => createDeferred.promise),
  };

  renderAdmin(adminApi);
  fireEvent.click(screen.getByRole("button", { name: "Add User" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Taylor New" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "taylor.new@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Create Account" }));

  expect(screen.queryByText("Taylor New")).not.toBeInTheDocument();
  createDeferred.resolve(createdUser);

  expect(await screen.findByText("Taylor New")).toBeInTheDocument();
  expect(await screen.findByText("Taylor New was created through the admin API.")).toBeInTheDocument();
  expect(adminApi.createUser).toHaveBeenCalledWith(
    "user-admin",
    expect.objectContaining({
      tenant_id: "tenant-example",
      email: "taylor.new@example.com",
      display_name: "Taylor New",
      role: "USER",
      group_ids: ["group-default-users"],
      active: true,
    }),
    expect.any(Object),
  );
});

test("admin console does not keep a local user when create fails", async () => {
  const adminApi: AdminConsoleApi = {
    createUser: vi.fn(async () => {
      throw new Error("User email already exists.");
    }),
  };

  renderAdmin(adminApi);
  fireEvent.click(screen.getByRole("button", { name: "Add User" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Duplicate Jane" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "jane.smith@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Create Account" }));

  expect(await screen.findByText("User was not created. User email already exists.")).toBeInTheDocument();
  expect(screen.queryByText("Duplicate Jane")).not.toBeInTheDocument();
});

test("admin reviews a pending request and approves Luna-only temporary access", async () => {
  const data = cloneData();
  const pending: User = {
    id: "user-request-jamie",
    tenant_id: "tenant-example",
    email: "jamie@example.com",
    display_name: "Jamie Rivera",
    role: "USER",
    group_ids: [],
    active: false,
    last_active: "Never",
    auth_method: "sso",
    access_request_status: "pending",
    access_requested_at: "2026-08-13T12:00:00Z",
  };
  data.users.push(pending);
  data.visibleUsers.push(pending);
  const approved: User = {
    ...pending,
    role: "TEMP_USER",
    active: true,
    group_ids: ["group-default-users"],
    access_request_status: "approved",
    access_reviewed_at: "2026-08-13T12:05:00Z",
  };
  const approveAccessRequest = vi.fn(async () => approved);
  const resetUserPassword = vi.fn(async () => ({ status: "password_set", user_id: approved.id, temporary: true }));

  renderAdmin({ approveAccessRequest, resetUserPassword }, data);
  expect(screen.getByRole("heading", { name: "Access requests" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Access level for Jamie Rivera"), {
    target: { value: "TEMP_USER" },
  });
  expect(screen.getByText("Luna only; requests stop after 30,000 reported tokens.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));

  expect(await screen.findByText(/approved as a Temp User with Luna-only access and a 30,000-token grant/)).toBeInTheDocument();
  expect(approveAccessRequest).toHaveBeenCalledWith(
    "user-admin",
    pending.id,
    "TEMP_USER",
    expect.any(Object),
  );
  expect(screen.queryByRole("heading", { name: "Access requests" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("Role for Jamie Rivera")).toHaveValue("TEMP_USER");
  expect(screen.getByRole("dialog", { name: "Set a password for Jamie Rivera" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: "temporary-password-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Set password" }));
  expect(await screen.findByText(/Password set for Jamie Rivera/)).toBeInTheDocument();
  expect(screen.getByText(/Sign in at .*jamie@example.com/)).toBeInTheDocument();
  expect(resetUserPassword).toHaveBeenCalledWith("user-admin", approved.id, { password: "temporary-password-123", temporary: true }, expect.any(Object));
});

test("admin console applies role changes only from the returned API user", async () => {
  const updatedJane: User = {
    ...cloneData().visibleUsers.find((user) => user.id === "user-jane")!,
    role: "POWER_USER",
  };
  const updateDeferred = deferred<User>();
  const adminApi: AdminConsoleApi = {
    updateUser: vi.fn(() => updateDeferred.promise),
  };

  renderAdmin(adminApi);
  const roleSelect = screen.getByLabelText("Role for Jane Smith") as HTMLSelectElement;
  expect(roleSelect.value).toBe("USER");

  fireEvent.change(roleSelect, { target: { value: "POWER_USER" } });
  expect(roleSelect.value).toBe("USER");
  updateDeferred.resolve(updatedJane);

  await waitFor(() => expect((screen.getByLabelText("Role for Jane Smith") as HTMLSelectElement).value).toBe("POWER_USER"));
  expect(adminApi.updateUser).toHaveBeenCalledWith(
    "user-admin",
    "user-jane",
    { role: "POWER_USER" },
    expect.any(Object),
  );
});

test("admin deletes a regular user through the admin API but never admins or themselves", async () => {
  const adminApi: AdminConsoleApi = {
    deleteUser: vi.fn(async () => {}),
  };

  renderAdmin(adminApi);

  // Tenant admins cannot delete other admins or their own account.
  expect(screen.getByRole("button", { name: "Delete Drew Parker" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Delete Alex Morgan" })).toBeDisabled();

  // Regular users in the tenant are deletable, and the row only disappears
  // after the API confirms.
  fireEvent.click(screen.getByRole("button", { name: "Delete Jane Smith" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
  expect(await screen.findByText("Jane Smith was permanently deleted.")).toBeInTheDocument();
  expect(adminApi.deleteUser).toHaveBeenCalledWith("user-admin", "user-jane", expect.any(Object));
  expect(screen.queryByLabelText("Role for Jane Smith")).not.toBeInTheDocument();
});

test("admin console keeps the user row when deletion fails at the API", async () => {
  const adminApi: AdminConsoleApi = {
    deleteUser: vi.fn(async () => {
      throw new Error("Tenant admins can only delete regular users in their own tenant.");
    }),
  };

  renderAdmin(adminApi);
  fireEvent.click(screen.getByRole("button", { name: "Delete Jane Smith" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete account" }));

  expect(
    await screen.findByText(
      "Jane Smith was not deleted. Tenant admins can only delete regular users in their own tenant.",
    ),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Role for Jane Smith")).toBeInTheDocument();
});

test("admin console keeps users, platform groups, and model grants in separate tab sections", async () => {
  renderAdmin({});

  expect(screen.getByRole("heading", { name: "Users (5)" })).toBeInTheDocument();
  expect(screen.queryByText("Pending")).not.toBeInTheDocument();
  expect(screen.queryByText("AD Group Sync")).not.toBeInTheDocument();
  expect(screen.queryByText("Model Access by Group")).not.toBeInTheDocument();

  selectTab("Groups");
  expect(await screen.findByRole("heading", { name: "Groups" })).toBeInTheDocument();
  expect(screen.getByText(/Default Users stays protected for baseline access/i)).toBeInTheDocument();
  expect(screen.getByText("5 platform groups · 0 unassigned users")).toBeInTheDocument();
  expect(screen.getAllByText("1 platform member").length).toBeGreaterThan(0);
  expect(screen.getByText("Default group")).toBeInTheDocument();
  expect(screen.getByLabelText("Select Default Users for removal")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Remove Default Users" })).toBeDisabled();
  expect(screen.getAllByRole("tab", { name: "Users" }).length).toBeGreaterThan(1);
  expect(screen.getByRole("tab", { name: "Permissions" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Import" })).toBeInTheDocument();
  selectTab("Permissions");
  expect(screen.getByText("Group Permissions")).toBeInTheDocument();

  selectTab("Model Access");
  expect(await screen.findByRole("button", { name: "Sync models" })).toBeInTheDocument();
  expect(screen.getAllByText("6").length).toBeGreaterThan(0);
  expect(screen.getByText(/synced models/i)).toBeInTheDocument();
  expect(screen.getByText(/visible to users/i)).toBeInTheDocument();
  expect(screen.queryByLabelText("Model access group")).not.toBeInTheDocument();
  expect(screen.queryByText("o3-mini")).not.toBeInTheDocument();
});

test("tenant admin users tab never renders platform owner accounts", () => {
  const data = cloneData();
  data.me = { ...data.users.find((user) => user.id === "user-owner")! };
  // Simulate a stale or crafted payload that wrongly includes the platform owner.
  data.visibleUsers = [...data.users];

  renderAdmin({}, data);

  expect(screen.getByRole("heading", { name: "Users (5)" })).toBeInTheDocument();
  expect(screen.queryByText("Aperture Platform Owner")).not.toBeInTheDocument();
  expect(screen.queryByText("owner@aperture.local")).not.toBeInTheDocument();
  expect(screen.getByText("Alex Morgan")).toBeInTheDocument();
  expect(screen.getByText("Jane Smith")).toBeInTheDocument();
});

test("tenant admins can inspect peer profile context without seeing platform owners", () => {
  const data = cloneData();
  data.visibleUsers = data.visibleUsers.map((user) =>
    user.id === "user-drew"
      ? {
          ...user,
          firm_name: "Drew Parker Legal",
          bio: "Tenant administration and litigation operations.",
          phone: "+1 555 0199",
          avatar_url: "https://images.example.test/drew-parker.png",
          website_url: "https://drew.example.com",
        }
      : user,
  );

  renderAdmin({}, data);

  const drewIdentity = screen.getByText("Drew Parker").closest(".user-identity-cell");
  expect(drewIdentity).toHaveAttribute(
    "data-tooltip",
    [
      "Drew Parker",
      "Email: drew.parker@example.com",
      "Phone: +1 555 0199",
      "Position: Drew Parker Legal",
      "Bio: Tenant administration and litigation operations.",
      "Website: https://drew.example.com",
      "Role: Admin",
    ].join("\n"),
  );
  expect(drewIdentity?.querySelector(".mini-avatar img")).toHaveAttribute(
    "src",
    "https://images.example.test/drew-parker.png",
  );
  expect(screen.queryByText("Aperture Platform Owner")).not.toBeInTheDocument();
  expect(screen.queryByText("owner@aperture.local")).not.toBeInTheDocument();
});

test("admin model access sync refreshes the tenant model catalog", async () => {
  const existingModels = cloneData().models.filter((item) => item.platform_enabled);
  const syncedModel: ModelConfig = {
    ...existingModels[0],
    id: "openrouter-anthropic-claude-3-5-sonnet",
    provider_id: "provider-openrouter",
    provider_name: "OpenRouter",
    name: "Anthropic: Claude 3.5 Sonnet",
    upstream_model_id: "anthropic/claude-3.5-sonnet",
    tenant_restricted: true,
    group_ids: [],
    knowledge_base_ids: ["kb-litigation-playbook"],
    tool_ids: ["tool-citation-checker"],
  };
  const adminApi: AdminConsoleApi = {
    syncModelAccess: vi.fn(async () => [...existingModels, syncedModel]),
  };

  renderAdmin(adminApi);
  selectTab("Model Access");
  expect(screen.queryByText("Anthropic: Claude 3.5 Sonnet")).not.toBeInTheDocument();

  fireEvent.click(await screen.findByRole("button", { name: "Sync models" }));

  expect(await screen.findByText("Anthropic: Claude 3.5 Sonnet")).toBeInTheDocument();
  expect(await screen.findByText("Synced 7 models into Model Access.")).toBeInTheDocument();
  expect(adminApi.syncModelAccess).toHaveBeenCalledWith("user-admin", expect.any(Object));
  expect(screen.getByRole("status")).toHaveClass("inline-warning", "action-status-toast");

  fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
  expect(screen.queryByText("Synced 7 models into Model Access.")).not.toBeInTheDocument();
});

test("admin model access loads the management catalog separately from chat-visible bootstrap models", async () => {
  const baseData = cloneData();
  const catalogOnlyModel: ModelConfig = {
    ...baseData.models[0],
    id: "provider-openrouter-anthropic-claude-3-5-sonnet",
    provider_id: "provider-openrouter",
    provider_name: "OpenRouter",
    name: "Anthropic: Claude 3.5 Sonnet",
    upstream_model_id: "anthropic/claude-3.5-sonnet",
    platform_enabled: true,
    group_ids: [],
  };
  const fullCatalog = [...baseData.models.filter((item) => item.platform_enabled), catalogOnlyModel];
  const initialData = cloneData();
  initialData.models = fullCatalog.filter((item) => item.group_ids.length > 0);
  const catalog = deferred<ModelConfig[]>();
  const adminApi: AdminConsoleApi = {
    listModelAccess: vi.fn(() => catalog.promise),
  };

  function Harness() {
    const [data, setData] = useState<BootstrapData>(() => initialData);
    return <AdminConsole data={data} onDataChange={setData} adminApi={adminApi} />;
  }

  render(<Harness />);
  selectTab("Model Access");

  expect(screen.queryByText("Anthropic: Claude 3.5 Sonnet")).not.toBeInTheDocument();
  catalog.resolve(fullCatalog);
  expect(await screen.findByText("Anthropic: Claude 3.5 Sonnet")).toBeInTheDocument();
  expect(screen.getByText("OpenRouter: openai/gpt-4o-mini")).toBeInTheDocument();
  expect(adminApi.listModelAccess).toHaveBeenCalledWith("user-admin", expect.any(Object));
});

test("admin model access filters the table by model name search", async () => {
  const initialData = cloneData();
  const glmModel: ModelConfig = {
    ...initialData.models[0],
    id: "openrouter-zai-glm-5-2",
    provider_id: "provider-openrouter",
    provider_name: "OpenRouter",
    name: "Z.ai: GLM 5.2",
    upstream_model_id: "z-ai/glm-5.2",
    platform_enabled: true,
    group_ids: [],
  };
  initialData.models = [...initialData.models, glmModel];

  renderAdmin({}, initialData);
  selectTab("Model Access");

  const search = await screen.findByLabelText("Search model names");
  expect(screen.getByRole("radio", { name: /All/ })).toHaveAttribute("aria-checked", "true");
  expect(screen.getByRole("button", { name: "Filter by provider" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Filter by model lab" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Filter by runtime route" })).toBeInTheDocument();
  expect(screen.getByText("Z.ai: GLM 5.2")).toBeInTheDocument();

  fireEvent.change(search, { target: { value: "glm" } });
  expect(screen.getByText("Z.ai: GLM 5.2")).toBeInTheDocument();
  expect(screen.queryByText("gpt-4o")).not.toBeInTheDocument();

  fireEvent.change(search, { target: { value: "gpt" } });
  expect(screen.getAllByText("gpt-4o").length).toBeGreaterThan(0);
  expect(screen.getByText("OpenAI: GPT-5.5")).toBeInTheDocument();
  expect(screen.queryByText("Z.ai: GLM 5.2")).not.toBeInTheDocument();

  fireEvent.change(search, { target: { value: "no-such-model" } });
  expect(screen.getByText('No models match "no-such-model".')).toBeInTheDocument();

  fireEvent.change(search, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Filter by runtime route" }));
  fireEvent.change(screen.getByLabelText("Runtime route contains"), { target: { value: "z-ai" } });
  expect(screen.getByText("Z.ai: GLM 5.2")).toBeInTheDocument();
  expect(screen.queryByText("OpenAI: GPT-5.5")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));

  fireEvent.click(screen.getByRole("radio", { name: /Disabled/ }));
  expect(screen.getByText("Z.ai: GLM 5.2")).toBeInTheDocument();
});

test("admin model access user toggle persists through the admin API", async () => {
  const initialData = cloneData();
  initialData.models = initialData.models.map((item) =>
    item.id === "openrouter-openai-gpt-5-5" ? { ...item, group_ids: [] } : item,
  );
  const model = initialData.models.find((item) => item.id === "openrouter-openai-gpt-5-5")!;
  const adminApi: AdminConsoleApi = {
    updateModelAccess: vi.fn(async (_actorUserId, _modelId, patch) => ({
      ...model,
      group_ids: patch.group_ids,
      tenant_restricted: true,
    })),
  };

  renderAdmin(adminApi, initialData);
  selectTab("Model Access");
  const grantSwitch = await screen.findByRole("switch", { name: "Enable OpenAI: GPT-5.5 for users" });
  expect(grantSwitch).toHaveAttribute("aria-checked", "false");

  fireEvent.click(grantSwitch);

  await waitFor(() =>
    expect(adminApi.updateModelAccess).toHaveBeenCalledWith(
      "user-admin",
      "openrouter-openai-gpt-5-5",
      // The default group is only for a model that never had any.
      { group_ids: ["group-default-users"], restore_previous_groups: true },
      expect.any(Object),
    ),
  );
});

test("admin model access explains that groups are required before enabling models", async () => {
  const initialData = cloneData();
  initialData.groups = [];
  initialData.users = initialData.users.map((user) => ({ ...user, group_ids: [] }));
  initialData.visibleUsers = initialData.visibleUsers.map((user) => ({ ...user, group_ids: [] }));
  initialData.models = initialData.models.map((model) => ({ ...model, group_ids: [] }));
  const adminApi: AdminConsoleApi = {
    updateModelAccess: vi.fn(),
  };

  renderAdmin(adminApi, initialData);
  selectTab("Model Access");

  expect(await screen.findByText("Create a group before enabling models.")).toBeInTheDocument();
  expect(screen.getByText(/Users inherit a model only after they belong to an allowed group/i)).toBeInTheDocument();
  const grantSwitch = await screen.findByRole("switch", { name: "Enable OpenAI: GPT-5.5 for users" });
  expect(grantSwitch).toBeDisabled();
  fireEvent.click(grantSwitch);
  expect(adminApi.updateModelAccess).not.toHaveBeenCalled();
  expect(screen.getAllByText("Create a group first").length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "No groups available for OpenAI: GPT-5.5" })).toBeDisabled();
  expect(screen.getAllByText("No groups yet").length).toBeGreaterThan(0);
});

test("admin model access group editor persists groups per model", async () => {
  const model = cloneData().models.find((item) => item.id === "gpt-4o")!;
  const adminApi: AdminConsoleApi = {
    updateModelAccess: vi.fn(async (_actorUserId, _modelId, patch) => ({
      ...model,
      group_ids: patch.group_ids,
      tenant_restricted: true,
    })),
  };

  renderAdmin(adminApi);
  selectTab("Model Access");
  fireEvent.click(await screen.findByRole("button", { name: "Edit groups for gpt-4o" }));
  fireEvent.click(await screen.findByLabelText("Allow gpt-4o for HR"));

  await waitFor(() =>
    expect(adminApi.updateModelAccess).toHaveBeenCalledWith(
      "user-admin",
      "gpt-4o",
      { group_ids: ["group-litigation", "group-corporate", "group-default-users", "group-hr"] },
      expect.any(Object),
    ),
  );
});

test("admin console creates and removes platform groups", async () => {
  const createdGroup: Group = {
    id: "group-trial-team",
    tenant_id: "tenant-example",
    name: "Trial Team",
    distinguished_name: "Platform-managed group",
    entra_object_id: "platform-group-trial-team",
    synced: true,
    user_count: 0,
    permissions: {},
  };
  const adminApi: AdminConsoleApi = {
    createGroup: vi.fn(async () => createdGroup),
    deleteGroups: vi.fn(async (_actorUserId, groupIds) => ({ deletedGroupIds: groupIds, turnedOff: [] })),
  };

  renderAdmin(adminApi);
  selectTab("Groups");
  fireEvent.click(await screen.findByRole("button", { name: "Add Group" }));
  fireEvent.change(screen.getByLabelText("Group name"), { target: { value: "Trial Team" } });
  fireEvent.click(screen.getByRole("button", { name: "Create group" }));

  expect((await screen.findAllByText("Trial Team")).length).toBeGreaterThan(0);
  expect(adminApi.createGroup).toHaveBeenCalledWith(
    "user-admin",
    expect.objectContaining({ name: "Trial Team", distinguished_name: "Platform-managed group" }),
    expect.any(Object),
  );

  fireEvent.click(screen.getByLabelText("Select Trial Team for removal"));
  fireEvent.click(screen.getByRole("button", { name: "Remove selected" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove group" }));

  await waitFor(() =>
    expect(adminApi.deleteGroups).toHaveBeenCalledWith(
      "user-admin",
      ["group-trial-team"],
      expect.any(Object),
    ),
  );
});

test("a refused permission change leaves the toggle showing what the server still holds", async () => {
  // A toggle that stays flipped after the server refuses tells an admin that
  // access was granted when it was not.
  const adminApi: AdminConsoleApi = {
    updateGroup: vi.fn(async () => {
      throw new Error("Server refused");
    }),
  };

  renderAdmin(adminApi);
  selectTab("Groups");
  fireEvent.click(await screen.findByText("Corporate"));
  expect(await screen.findByRole("region", { name: "Corporate group settings" })).toBeInTheDocument();
  selectTab("Permissions");

  const apiPermission = screen.getByRole("switch", { name: "Can use API" });
  expect(apiPermission).toHaveAttribute("aria-checked", "false");

  fireEvent.click(apiPermission);

  await waitFor(() => expect(adminApi.updateGroup).toHaveBeenCalled());
  await waitFor(() =>
    expect(screen.getByRole("switch", { name: "Can use API" })).toHaveAttribute("aria-checked", "false"),
  );
  expect(screen.getByText(/Nothing was changed\./)).toBeInTheDocument();
});

test("admin group editor persists membership and expanded default-on permissions", async () => {
  const data = cloneData();
  const corporate = data.groups.find((group) => group.id === "group-corporate")!;
  const jane = data.visibleUsers.find((user) => user.id === "user-jane")!;
  const adminApi: AdminConsoleApi = {
    updateGroup: vi.fn(async (_actorUserId, _groupId, patch) => ({
      ...corporate,
      ...patch,
    })),
    updateUser: vi.fn(async (_actorUserId, _userId, patch) => ({
      ...jane,
      ...patch,
    })),
  };

  renderAdmin(adminApi);
  selectTab("Groups");
  fireEvent.click(await screen.findByText("Corporate"));

  expect(await screen.findByRole("region", { name: "Corporate group settings" })).toBeInTheDocument();
  selectTab("Permissions");
  const chatPermission = screen.getByRole("switch", { name: "Can use chat" });
  const apiPermission = screen.getByRole("switch", { name: "Can use API" });
  expect(chatPermission).toHaveAttribute("aria-checked", "true");
  expect(apiPermission).toHaveAttribute("aria-checked", "false");

  fireEvent.click(chatPermission);

  await waitFor(() =>
    expect(adminApi.updateGroup).toHaveBeenCalledWith(
      "user-admin",
      "group-corporate",
      {
        permissions: expect.objectContaining({
          chat_access: false,
          agents_access: true,
          tools_access: true,
        }),
      },
      expect.any(Object),
    ),
  );

  fireEvent.click(apiPermission);

  await waitFor(() =>
    expect(adminApi.updateGroup).toHaveBeenLastCalledWith(
      "user-admin",
      "group-corporate",
      {
        permissions: expect.objectContaining({
          chat_access: false,
          api_access: true,
        }),
      },
      expect.any(Object),
    ),
  );

  selectTab("Users", { last: true });
  fireEvent.click(screen.getByRole("switch", { name: "Add Jane Smith to Corporate" }));

  await waitFor(() =>
    expect(adminApi.updateUser).toHaveBeenCalledWith(
      "user-admin",
      "user-jane",
      { group_ids: ["group-litigation", "group-corporate"] },
      expect.any(Object),
    ),
  );
});

test("a tenant admin creates a group with Add me on and joins it", async () => {
  const createdGroup: Group = {
    id: "group-trial-team",
    tenant_id: "tenant-example",
    name: "Trial Team",
    distinguished_name: "Platform-managed group",
    entra_object_id: "",
    synced: true,
    user_count: 1,
    permissions: {},
    created_by_user_id: "user-admin",
  };
  const adminApi: AdminConsoleApi = { createGroup: vi.fn(async () => createdGroup) };

  renderAdmin(adminApi);
  selectTab("Groups");
  fireEvent.click(await screen.findByRole("button", { name: "Add Group" }));
  expect(screen.getByRole("switch", { name: "Add me to this group" })).toHaveAttribute("aria-checked", "true");
  fireEvent.change(screen.getByLabelText("Group name"), { target: { value: "Trial Team" } });
  fireEvent.click(screen.getByRole("button", { name: "Create group" }));

  await waitFor(() =>
    expect(adminApi.createGroup).toHaveBeenCalledWith(
      "user-admin",
      expect.objectContaining({ name: "Trial Team", add_me: true }),
      expect.any(Object),
    ),
  );
  expect(await screen.findByText("Trial Team was created, and you are a member.")).toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "Remove me from Trial Team" })).toHaveAttribute("aria-checked", "true");
  const card = screen.getByLabelText("Select Trial Team for removal").closest(".managed-group-card") as HTMLElement;
  expect(within(card).getByText("1 platform member")).toBeInTheDocument();
});

test("a tenant admin can turn Add me off before creating a group", async () => {
  const createdGroup: Group = {
    id: "group-trial-team",
    tenant_id: "tenant-example",
    name: "Trial Team",
    distinguished_name: "Platform-managed group",
    entra_object_id: "",
    synced: true,
    user_count: 0,
    permissions: {},
    created_by_user_id: "user-admin",
  };
  const adminApi: AdminConsoleApi = { createGroup: vi.fn(async () => createdGroup) };

  renderAdmin(adminApi);
  selectTab("Groups");
  fireEvent.click(await screen.findByRole("button", { name: "Add Group" }));
  fireEvent.click(screen.getByRole("switch", { name: "Add me to this group" }));
  fireEvent.change(screen.getByLabelText("Group name"), { target: { value: "Trial Team" } });
  fireEvent.click(screen.getByRole("button", { name: "Create group" }));

  await waitFor(() =>
    expect(adminApi.createGroup).toHaveBeenCalledWith(
      "user-admin",
      expect.objectContaining({ name: "Trial Team", add_me: false }),
      expect.any(Object),
    ),
  );
  expect(await screen.findByText("Trial Team was added as a platform group.")).toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "Add me to Trial Team" })).toHaveAttribute("aria-checked", "false");
});

test("a platform owner sees no Add me switch and never asks to join a new group", async () => {
  const data = cloneData();
  data.me = data.users.find((user) => user.role === "PLATFORM_OWNER")!;
  const adminApi: AdminConsoleApi = {
    createGroup: vi.fn(async (_actor, payload) => ({ ...payload, id: "group-new", user_count: 0 }) as Group),
  };

  renderAdmin(adminApi, data);
  selectTab("Groups");
  fireEvent.click(await screen.findByRole("button", { name: "Add Group" }));
  expect(screen.queryByRole("switch", { name: "Add me to this group" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Group name"), { target: { value: "Owner Team" } });
  fireEvent.click(screen.getByRole("button", { name: "Create group" }));

  await waitFor(() => expect(adminApi.createGroup).toHaveBeenCalled());
  const payload = vi.mocked(adminApi.createGroup!).mock.calls[0][1] as { add_me?: boolean };
  expect(payload.add_me).toBe(false);
});

test("a tenant admin adds and removes themself in a group they created", async () => {
  const data = cloneData();
  data.groups = data.groups.map((group) =>
    group.id === "group-corporate" ? { ...group, created_by_user_id: "user-admin" } : group,
  );
  const adminApi: AdminConsoleApi = {
    updateUser: vi.fn(),
    setOwnGroupMembership: vi.fn(async (_actor, groupId, member) => ({
      ...data.me,
      group_ids: member ? [...data.me.group_ids, groupId] : data.me.group_ids,
    })),
  };

  renderAdmin(adminApi, data);
  selectTab("Groups");
  fireEvent.click(await screen.findByText("Corporate"));
  const card = screen.getByLabelText("Select Corporate for removal").closest(".managed-group-card") as HTMLElement;
  expect(within(card).getByText("0 platform members")).toBeInTheDocument();
  expect(screen.getByText(/You created this group, so you can add yourself\./)).toBeInTheDocument();
  const myRow = screen.getByRole("row", { name: /Alex Morgan/ });
  expect(within(myRow).getByText("You")).toBeInTheDocument();

  fireEvent.click(within(myRow).getByRole("switch", { name: "Add me to Corporate" }));

  await waitFor(() =>
    expect(adminApi.setOwnGroupMembership).toHaveBeenCalledWith("user-admin", "group-corporate", true, expect.any(Object)),
  );
  expect(await screen.findByText("You are now a member of Corporate.")).toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "Remove me from Corporate" })).toHaveAttribute("aria-checked", "true");
  expect(within(card).getByText("1 platform member")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("switch", { name: "Remove me from Corporate" }));

  await waitFor(() =>
    expect(adminApi.setOwnGroupMembership).toHaveBeenLastCalledWith("user-admin", "group-corporate", false, expect.any(Object)),
  );
  expect(await screen.findByText("You are no longer a member of Corporate.")).toBeInTheDocument();
  expect(within(card).getByText("0 platform members")).toBeInTheDocument();
  expect(adminApi.updateUser).not.toHaveBeenCalled();
});

test("a tenant admin cannot join someone else's group or add another administrator", async () => {
  const data = cloneData();
  data.groups = data.groups.map((group) =>
    group.id === "group-corporate" ? { ...group, created_by_user_id: "user-drew" } : group,
  );
  renderAdmin({ setOwnGroupMembership: vi.fn(), updateUser: vi.fn() }, data);
  selectTab("Groups");
  fireEvent.click(await screen.findByText("Corporate"));

  expect(screen.getByText(/Only your service team can add administrators to a group\./)).toBeInTheDocument();
  const mySwitch = screen.getByRole("switch", { name: "Add Alex Morgan to Corporate" });
  expect(mySwitch).toBeDisabled();
  expect(mySwitch).toHaveAttribute("data-tooltip", "You can add yourself only to groups you created");
  const peerSwitch = screen.getByRole("switch", { name: "Add Drew Parker to Corporate" });
  expect(peerSwitch).toBeDisabled();
  expect(peerSwitch).toHaveAttribute("data-tooltip", "Only your service team can add or remove administrators");
  expect(document.body).not.toHaveTextContent(/platform owner/i);
});

test("other administrators stay locked even in a group the tenant admin created", async () => {
  const data = cloneData();
  data.groups = data.groups.map((group) =>
    group.id === "group-corporate" ? { ...group, created_by_user_id: "user-admin" } : group,
  );
  renderAdmin({ setOwnGroupMembership: vi.fn(), updateUser: vi.fn() }, data);
  selectTab("Groups");
  fireEvent.click(await screen.findByText("Corporate"));

  expect(screen.getByRole("switch", { name: "Add me to Corporate" })).toBeEnabled();
  expect(screen.getByRole("switch", { name: "Add Drew Parker to Corporate" })).toBeDisabled();
});

test("admin group import adds platform users to the selected group", async () => {
  const data = cloneData();
  const maya = data.visibleUsers.find((user) => user.id === "user-maya")!;
  const adminApi: AdminConsoleApi = {
    updateUser: vi.fn(async (_actorUserId, _userId, patch) => ({
      ...maya,
      ...patch,
    })),
  };

  renderAdmin(adminApi);
  selectTab("Groups");
  fireEvent.click(await screen.findByText("Litigation"));
  selectTab("Import");
  fireEvent.change(await screen.findByLabelText("User emails"), {
    target: { value: "maya.patel@example.com" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add users to group" }));

  await waitFor(() =>
    expect(adminApi.updateUser).toHaveBeenCalledWith(
      "user-admin",
      "user-maya",
      { group_ids: ["group-default-users", "group-litigation"] },
      expect.any(Object),
    ),
  );
  expect(await screen.findByText("Added 1 user to Litigation.")).toBeInTheDocument();
});

const SIGNED_SIGN_IN_URL = "https://hermes.example.local/oauth/authorize?state=signed-by-the-server";
const HERMES_ACTION_ID = "tool-hermes-agent-mcp";

function blankSignInWindow() {
  const opened = {
    opener: window as unknown,
    closed: false,
    location: { href: "about:blank" },
    close: vi.fn(() => {
      opened.closed = true;
    }),
  };
  return opened;
}

/** Replaces window.open for one test and puts the real one back afterwards. */
function stubWindowOpen(opened: ReturnType<typeof blankSignInWindow> | null) {
  const open = vi.spyOn(window, "open").mockReturnValue(opened as unknown as Window | null);
  onTestFinished(() => open.mockRestore());
  return open;
}

async function authorizeButton() {
  selectTab("Connections");
  return (await screen.findByRole("button", { name: "Authorize Hermes Agent MCP" })) as HTMLButtonElement;
}

test("Authorize on a chat output action opens the server-signed sign-in address in a new window", async () => {
  const opened = blankSignInWindow();
  const open = stubWindowOpen(opened);
  const getToolSignInUrl = vi.fn(async () => SIGNED_SIGN_IN_URL);
  renderAdmin({ getToolSignInUrl });

  const button = await authorizeButton();
  // Nothing in the page is a provider address the browser put together.
  expect(screen.queryByRole("link", { name: /Authorize/ })).not.toBeInTheDocument();
  expect(document.body.innerHTML).not.toContain(`state=${HERMES_ACTION_ID}`);
  expect(document.body.innerHTML).not.toContain("hermes.example.local");
  fireEvent.click(button);

  expect(open).toHaveBeenCalledWith("about:blank", "_blank");
  expect(
    await screen.findByText("Finish signing in to Hermes Agent MCP in the window that just opened."),
  ).toBeInTheDocument();
  expect(getToolSignInUrl).toHaveBeenCalledWith("user-admin", HERMES_ACTION_ID);
  expect(opened.opener).toBeNull();
  expect(opened.location.href).toBe(SIGNED_SIGN_IN_URL);
  expect(opened.close).not.toHaveBeenCalled();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("Authorize is disabled while the sign-in address is being fetched", async () => {
  stubWindowOpen(blankSignInWindow());
  const request = deferred<string>();
  renderAdmin({ getToolSignInUrl: vi.fn(() => request.promise) });

  const button = await authorizeButton();
  fireEvent.click(button);
  await waitFor(() => expect(button).toBeDisabled());
  request.resolve(SIGNED_SIGN_IN_URL);
  await waitFor(() => expect(button).toBeEnabled());
});

test("a refused sign-in closes the blank window and gives the server's reason", async () => {
  const opened = blankSignInWindow();
  stubWindowOpen(opened);
  renderAdmin({
    getToolSignInUrl: vi.fn(async () => {
      throw new Error("This action has no provider sign-in address.");
    }),
  });

  fireEvent.click(await authorizeButton());

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn't start sign-in for Hermes Agent MCP: This action has no provider sign-in address.",
  );
  expect(opened.close).toHaveBeenCalledOnce();
  expect(opened.location.href).toBe("about:blank");
});

test("a sign-in window the browser blocked is explained, and never reported as started", async () => {
  stubWindowOpen(null);
  renderAdmin({ getToolSignInUrl: vi.fn(async () => SIGNED_SIGN_IN_URL) });

  fireEvent.click(await authorizeButton());

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Your browser stopped the sign-in window from opening. Allow pop-ups for this site, then choose Authorize again.",
  );
  expect(screen.queryByText(/window that just opened/)).not.toBeInTheDocument();
});

test("a refused sign-in is reported even when the window was blocked too", async () => {
  stubWindowOpen(null);
  renderAdmin({
    getToolSignInUrl: vi.fn(async () => {
      throw new Error("Only administrators can start sign-in.");
    }),
  });

  fireEvent.click(await authorizeButton());

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn't start sign-in for Hermes Agent MCP: Only administrators can start sign-in.",
  );
});

test.each([
  ["a blank client ID", { client_id: "   " }],
  ["no client ID", { client_id: undefined }],
  ["a blank provider sign-in address", { oauth_authorization_url: " " }],
])("an action with %s shows no Authorize button", async (_label, patch) => {
  const data = cloneData();
  data.tools = data.tools.map((tool) => (tool.id === HERMES_ACTION_ID ? { ...tool, ...patch } : tool));
  renderAdmin({ getToolSignInUrl: vi.fn() }, data);
  selectTab("Connections");

  expect(await screen.findByRole("switch", { name: "Enable Hermes Agent MCP" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Authorize/ })).not.toBeInTheDocument();
});

test.each([
  ["no admin API", undefined],
  ["an admin API without provider sign-in", {}],
])("with %s, Authorize is disabled, says why, and opens no window", async (_label, adminApi) => {
  const open = stubWindowOpen(null);
  render(<AdminConsole data={cloneData()} onDataChange={vi.fn()} adminApi={adminApi} />);

  const button = await authorizeButton();
  expect(button).toBeDisabled();
  expect(button).toHaveAttribute("data-tooltip", "Provider sign-in is not connected to the admin API");
  fireEvent.click(button);
  expect(open).not.toHaveBeenCalled();
});

test("admin audit tab renders tenant audit events from the admin API", async () => {
  const listAuditEvents = vi.fn(async () => [
    {
      id: "audit-tenant-1",
      tenant_id: "tenant-example",
      actor_id: "user-admin",
      actor_name: "Alex Morgan",
      actor_role: "TENANT_ADMIN",
      action: "admin.group_updated",
      action_type: "GROUP_UPDATED",
      target: "group-litigation",
      target_type: "Group",
      target_name: "Litigation",
      detail: "Permissions synced.",
      created_at: "2026-07-01T20:00:00Z",
      redacted: false,
      metadata: {},
    },
  ]);

  renderAdmin({ listAuditEvents });
  selectTab("Audit");

  expect(await screen.findByText("Admin Audit")).toBeInTheDocument();
  expect(await screen.findByText("Audit Trail")).toBeInTheDocument();
  for (const group of ["Security signals", "Identity & access", "Models & workspace"]) {
    expect(screen.getByRole("region", { name: group })).toBeInTheDocument();
  }
  expect(screen.getByRole("region", { name: "Activity by hour" })).toBeInTheDocument();
  const expandAll = screen.queryByRole("button", { name: "Expand all" });
  if (expandAll) fireEvent.click(expandAll);
  const auditEventsCard = await screen.findByRole("button", {
    name: "Audit events: 1 tenant events in range. Open investigation.",
  });
  const adminSignalRows = document.querySelectorAll(".audit-signal-row");
  expect(adminSignalRows).toHaveLength(18);
  adminSignalRows.forEach((row) => {
    expect(row.tagName).toBe("BUTTON");
    expect(row).toHaveAttribute("aria-haspopup", "dialog");
    expect(row).toHaveAttribute("data-tooltip", expect.stringContaining("review every record"));
  });
  fireEvent.click(auditEventsCard);
  const auditEventsDialog = screen.getByRole("dialog", { name: "Audit events" });
  expect(within(auditEventsDialog).getByText("GROUP_UPDATED")).toBeInTheDocument();
  expect(within(auditEventsDialog).getByText(/Alex Morgan.*Litigation.*Permissions synced/)).toBeInTheDocument();
  fireEvent.click(within(auditEventsDialog).getByRole("button", { name: "Close Audit events investigation" }));
  expandPanel("Audit Trail");
  expect(await screen.findByText("GROUP_UPDATED")).toBeInTheDocument();
  expect(screen.getByText(/Alex Morgan \(Admin\) · Group: Litigation · Permissions synced/)).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: /Refresh/ }).at(-1)!);
  await waitFor(() => expect(listAuditEvents).toHaveBeenCalledTimes(2));
});

test("admin console exposes phone-ready section tabs and labeled record cards", async () => {
  renderAdmin({});

  expect(screen.getByRole("tablist", { name: "Admin sections" })).toHaveClass(
    "management-console-tabs",
  );

  const userRow = screen.getByRole("row", { name: /Select Alex Morgan/ });
  expect(within(userRow).getByText("alex.morgan@example.com").closest("td")).toHaveAttribute(
    "data-label",
    "Name",
  );
  expect(within(userRow).getByRole("combobox", { name: "Role for Alex Morgan" }).closest("td")).toHaveAttribute(
    "data-label",
    "Role",
  );

  selectTab("Model Access");
  const modelRow = screen.getByRole("row", { name: /Enable gpt-4o for users/ });
  expect(within(modelRow).getByText("Azure OpenAI").closest("td")).toHaveAttribute(
    "data-label",
    "Provider",
  );
  expect(within(modelRow).getByRole("button", { name: "Edit groups for gpt-4o" }).closest("td")).toHaveAttribute(
    "data-label",
    "Groups",
  );

  selectTab("Groups");
  const groupUserRow = screen.getByRole("row", { name: /Alex Morgan.*Add Alex Morgan to Default Users/ });
  expect(within(groupUserRow).getByText("Admin").closest("td")).toHaveAttribute("data-label", "Role");
  expect(within(groupUserRow).getByRole("switch").closest("td")).toHaveAttribute("data-label", "Member");
});

test("admin analytics and audit monitors hide platform owner prompt records", async () => {
  const data = cloneData();
  data.visibleUsers = [...data.users];
  const promptRecords: UserPromptRecord[] = [
    {
      id: "message-jane-dlp",
      user_id: "user-jane",
      user_name: "Jane Smith",
      user_email: "jane.smith@example.com",
      user_role: "USER",
      thread_id: "thread-jane-dlp",
      thread_title: "Matter intake DLP check",
      model_id: "gpt-4o",
      content: "Please review this client matter for SSN exposure.",
      created_at: "Jul 6, 2026, 5:00 PM UTC",
      created_at_iso: "2026-07-06T23:00:00Z",
      response_message_id: "message-jane-dlp-response",
      response_content: "The saved output confirms that the matter should follow the restricted-data workflow.",
      response_status: "ok",
      response_truncated: false,
      alert_count: 1,
    },
    {
      id: "message-owner-private",
      user_id: "user-owner",
      user_name: "Aperture Platform Owner",
      user_email: "owner@aperture.local",
      thread_id: "thread-owner-private",
      thread_title: "Owner private governance",
      model_id: "gpt-4o",
      content: "Owner private platform query.",
      created_at: "Jul 6, 2026, 6:00 PM UTC",
      created_at_iso: "2026-07-07T00:00:00Z",
      alert_count: 1,
    },
  ];
  const alerts: SecurityAlert[] = [
    {
      id: "alert-jane-dlp",
      tenant_id: "tenant-example",
      user_id: "user-jane",
      user_name: "Jane Smith",
      rule_id: "ssn",
      rule_label: "Sensitive identifier",
      category: "dlp",
      severity: "high",
      snippet: "Please review this client matter for [REDACTED].",
      model_id: "gpt-4o",
      thread_id: "thread-jane-dlp",
      surface: "chat",
      created_at: "2026-07-06T23:00:00Z",
      acknowledged: false,
    },
    {
      id: "alert-owner-private",
      tenant_id: "tenant-example",
      user_id: "user-owner",
      user_name: "Aperture Platform Owner",
      rule_id: "owner-private",
      rule_label: "Owner private alert",
      category: "dlp",
      severity: "high",
      snippet: "Owner private platform query.",
      model_id: "gpt-4o",
      thread_id: "thread-owner-private",
      surface: "chat",
      created_at: "2026-07-07T00:00:00Z",
      acknowledged: false,
    },
  ];
  const adminApi: AdminConsoleApi = {
    listPromptActivity: vi.fn(async () => promptRecords),
    listSecurityAlerts: vi.fn(async () => alerts),
  };

  renderAdmin(adminApi, data);
  selectTab("Analytics");

  expandPanel("Model Activity");
  expect(await screen.findByText("Prompts by model")).toBeInTheDocument();
  expect(await screen.findByText("1 total prompts")).toBeInTheDocument();
  // Jane appears both as a record and in the new user filter option list.
  expect(screen.getAllByText("Jane Smith").length).toBeGreaterThan(0);
  expect(screen.queryByText("Owner private platform query.")).not.toBeInTheDocument();
  // The section user filter never lists platform owners.
  const analyticsUserNames = filterUserNames("Model activity filter user");
  expect(analyticsUserNames).not.toContain("Aperture Platform Owner");
  expect(analyticsUserNames).toContain("Jane Smith");

  selectTab("Audit");
  expect(await screen.findByText("User Prompt Activity")).toBeInTheDocument();
  const promptWatchlistCard = await screen.findByRole("button", {
    name: "Prompt watchlist: 1 active DLP or misuse alerts. Open investigation.",
  });
  fireEvent.click(promptWatchlistCard);
  const promptWatchlistDialog = screen.getByRole("dialog", { name: "Prompt watchlist" });
  expect(within(promptWatchlistDialog).getByText("Sensitive identifier")).toBeInTheDocument();
  expect(within(promptWatchlistDialog).getByText(/Jane Smith.*gpt-4o.*high dlp/i)).toBeInTheDocument();
  expect(within(promptWatchlistDialog).queryByText("Owner private alert")).not.toBeInTheDocument();
  fireEvent.click(
    within(promptWatchlistDialog).getByRole("button", { name: "Close Prompt watchlist investigation" }),
  );
  expandPanel("User Prompt Activity");
  expandPanel("Security Alerts");
  expect(screen.getByText("Matter intake DLP check")).toBeInTheDocument();
  expect(screen.getByText("Sensitive identifier")).toBeInTheDocument();
  expect(screen.queryByText("Owner private governance")).not.toBeInTheDocument();
  expect(screen.queryByText("Owner private alert")).not.toBeInTheDocument();
  const promptFilterNames = filterUserNames("Prompt activity filter user");
  expect(promptFilterNames).not.toContain("Aperture Platform Owner");
  expect(promptFilterNames).not.toContain("Drew Parker");
  // Both the prompt drilldown and the new audit user filter list these users.
  expect(promptFilterNames).toContain("Alex Morgan");
  expect(promptFilterNames).toContain("Jane Smith");
  fireEvent.click(screen.getByRole("button", { name: "Preview prompt and model output: Matter intake DLP check" }));
  const previewDialog = screen.getByRole("dialog", { name: "Prompt and model output" });
  expect(within(previewDialog).getByText(/SSN exposure/)).toBeInTheDocument();
  expect(within(previewDialog).getByText(/restricted-data workflow/)).toBeInTheDocument();
});

test("admin analytics shows user-submitted platform issue reports", async () => {
  const listIssueReports = vi.fn(async () => [
    {
      id: "issue-admin-visible",
      tenant_id: sampleData.currentTenant.id,
      user_id: "user-jane",
      user_name: "Jane Smith",
      subject: "Knowledge access label is wrong",
      body: "The row shows a person after sharing with Default Users.",
      screenshot_filename: null,
      screenshot_mime_type: null,
      screenshot_size_bytes: null,
      created_at: "2026-08-20T18:00:00Z",
    },
  ]);
  renderAdmin({ listIssueReports });

  selectTab("Analytics");
  expandPanel("Chat Feedback");

  expect(await screen.findByText("Knowledge access label is wrong")).toBeInTheDocument();
  expect(screen.getByText("Issue reports").closest(".feedback-summary-card")).toHaveTextContent("1");
  fireEvent.click(screen.getByRole("button", {
    name: "Preview issue report: Knowledge access label is wrong",
  }));
  expect(screen.getByRole("dialog", { name: "Platform issue report" })).toHaveTextContent(
    "The row shows a person after sharing with Default Users.",
  );
});

test("audit and analytics user filters narrow records and exports to one user", async () => {
  const promptRecords: PromptActivityRecord[] = [
    {
      id: "message-jane-1",
      user_id: "user-jane",
      user_name: "Jane Smith",
      user_email: "jane@aperture.local",
      thread_id: "thread-jane-1",
      thread_title: "Jane thread",
      model_id: "gpt-4o",
      content: "Jane asks about intake.",
      created_at: "Jul 6, 2026, 5:00 PM UTC",
      created_at_iso: "2026-07-06T23:00:00Z",
      alert_count: 0,
    },
    {
      id: "message-casey-1",
      user_id: "user-casey",
      user_name: "Casey Doe",
      user_email: "casey@aperture.local",
      thread_id: "thread-casey-1",
      thread_title: "Casey thread",
      model_id: "gpt-4o",
      content: "Casey asks about billing.",
      created_at: "Jul 6, 2026, 6:00 PM UTC",
      created_at_iso: "2026-07-07T00:00:00Z",
      alert_count: 0,
    },
  ];
  const adminApi: AdminConsoleApi = {
    listPromptActivity: vi.fn(async () => promptRecords),
    listSecurityAlerts: vi.fn(async () => []),
  };

  renderAdmin(adminApi);
  selectTab("Audit");
  expect(await screen.findByText("User Prompt Activity")).toBeInTheDocument();
  expandPanel("User Prompt Activity");
  await waitFor(() => expect(adminApi.listPromptActivity).toHaveBeenCalledWith("user-admin", undefined, expect.any(Object)));
  expect(screen.getByText("Jane thread")).toBeInTheDocument();
  expect(screen.getByText("Casey thread")).toBeInTheDocument();

  // Filter to Jane: Casey's records disappear from the audit surfaces.
  pickFilterUsers("Prompt activity filter user", "Jane Smith");
  expect(screen.getByText("Jane thread")).toBeInTheDocument();
  expect(screen.queryByText("Casey thread")).not.toBeInTheDocument();

  // A second tick brings Casey back alongside Jane.
  pickFilterUsers("Prompt activity filter user", "Casey Doe");
  expect(screen.getByText("Jane thread")).toBeInTheDocument();
  expect(screen.getByText("Casey thread")).toBeInTheDocument();
  pickFilterUsers("Prompt activity filter user", "Casey Doe");

  // The date range still applies on top of the user filter.
  fireEvent.change(screen.getByLabelText("Prompt activity filter start date"), {
    target: { value: "2027-01-01" },
  });
  expect(screen.queryByText("Jane thread")).not.toBeInTheDocument();
});

test("prompt preview loads and shows the clicked thread's full conversation", async () => {
  // Only the newest exchange fits the activity list window; the older turn
  // must come back from the thread drilldown fetch.
  const listedRecords: UserPromptRecord[] = [
    {
      id: "message-jane-turn-2",
      user_id: "user-jane",
      user_name: "Jane Smith",
      user_email: "jane@aperture.local",
      user_role: "USER",
      thread_id: "thread-jane-multi",
      thread_title: "Jane multi-turn intake",
      model_id: "gpt-4o",
      content: "Second question about retention windows.",
      created_at: "Jul 6, 2026, 6:00 PM UTC",
      created_at_iso: "2026-07-07T00:00:00Z",
      response_message_id: "message-jane-turn-2-response",
      response_content: "Second saved answer about retention.",
      response_status: "ok",
      alert_count: 0,
    },
  ];
  const fullThread: UserPromptRecord[] = [
    listedRecords[0],
    {
      id: "message-jane-turn-1",
      user_id: "user-jane",
      user_name: "Jane Smith",
      user_email: "jane@aperture.local",
      user_role: "USER",
      thread_id: "thread-jane-multi",
      thread_title: "Jane multi-turn intake",
      model_id: "gpt-4o",
      content: "First question about the intake form.",
      created_at: "Jul 6, 2026, 5:00 PM UTC",
      created_at_iso: "2026-07-06T23:00:00Z",
      response_message_id: "message-jane-turn-1-response",
      response_content: "First saved answer about intake.",
      response_status: "ok",
      alert_count: 0,
    },
  ];
  const adminApi: AdminConsoleApi = {
    listPromptActivity: vi.fn(async () => listedRecords),
    listThreadPromptActivity: vi.fn(async () => fullThread),
    listSecurityAlerts: vi.fn(async () => []),
  };

  renderAdmin(adminApi);
  selectTab("Audit");
  expect(await screen.findByText("User Prompt Activity")).toBeInTheDocument();
  expandPanel("User Prompt Activity");
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Preview prompt and model output: Jane multi-turn intake",
    }),
  );

  const dialog = screen.getByRole("dialog", { name: "Prompt and model output" });
  await waitFor(() =>
    expect(adminApi.listThreadPromptActivity).toHaveBeenCalledWith(
      "user-admin",
      "thread-jane-multi",
      expect.any(Object),
    ),
  );
  // The older exchange never appeared in the list; the drilldown fills it in.
  expect(
    await within(dialog).findByText("First question about the intake form."),
  ).toBeInTheDocument();
  expect(within(dialog).getByText("First saved answer about intake.")).toBeInTheDocument();
  expect(within(dialog).getByText("Second question about retention windows.")).toBeInTheDocument();
  expect(within(dialog).getByText("Second saved answer about retention.")).toBeInTheDocument();
  expect(within(dialog).getByText(/2 exchanges in this conversation, oldest first/)).toBeInTheDocument();

  // Exchanges read oldest-first and the clicked one is marked.
  const firstExchange = within(dialog).getByRole("article", { name: "Exchange 1 of 2" });
  const secondExchange = within(dialog).getByRole("article", { name: "Exchange 2 of 2" });
  expect(within(firstExchange).getByText("First question about the intake form.")).toBeInTheDocument();
  expect(within(secondExchange).getByText("Second question about retention windows.")).toBeInTheDocument();
  expect(firstExchange.className).not.toContain("is-selected");
  expect(secondExchange.className).toContain("is-selected");
  expect(within(secondExchange).getByText("Selected exchange")).toBeInTheDocument();
});

test("admin connections leads with workspace connectors, then response actions", async () => {
  const setConnectorHidden = vi.fn(async (_connector: Connector, hidden: boolean) => ({ hidden }));
  renderAdmin({}, cloneData(), { setConnectorHidden });
  selectTab("Connections");

  const connections = screen.getByRole("tabpanel", { name: "Connections" });
  const headings = within(connections).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
  expect(headings.indexOf("Connectors")).toBeGreaterThanOrEqual(0);
  expect(headings.indexOf("Connectors")).toBeLessThan(headings.indexOf("Chat output actions"));
  expect(within(connections).getByRole("button", { name: "New response action" })).toBeInTheDocument();
  expect(within(connections).getByRole("switch", { name: "Enable Box" })).toBeInTheDocument();

  fireEvent.click(within(connections).getByRole("button", { name: "Hide iManage from the attach menu" }));
  await waitFor(() => expect(setConnectorHidden).toHaveBeenCalledWith(expect.objectContaining({ id: "imanage" }), true));
  expect(
    await within(connections).findByRole("button", { name: "Show iManage in the attach menu" }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(await screen.findByText(/iManage is hidden/)).toBeInTheDocument();
});

test("SSO forms keep field labels aligned", () => {
  renderAdmin({});
  selectTab("SSO");
  fireEvent.click(screen.getByRole("button", { name: "Add SSO configuration" }));
  const ssoForm = screen.getByTestId("sso-create-form");
  expect(ssoForm.querySelector(":scope > label.connector-config-selector select")).toBeInTheDocument();
  for (const mark of Array.from(ssoForm.querySelectorAll(".required-mark"))) {
    expect(mark.parentElement).toHaveClass("connector-field-label");
  }
});

test("sso tab creates a tenant SSO configuration through the admin API", async () => {
  const createdConfig = {
    ...cloneData().ssoConfigs[0],
    id: "sso-new-google",
    name: "Google Workspace",
    issuer: "https://accounts.google.com",
    enforced: false,
    status: "ready" as const,
    mapped_groups: {},
  };
  const adminApi: AdminConsoleApi = { createSsoConfig: vi.fn(async () => createdConfig) };

  renderAdmin(adminApi);
  selectTab("SSO");
  fireEvent.click(screen.getByRole("button", { name: "Add SSO configuration" }));
  fireEvent.change(screen.getByLabelText("Identity provider preset"), { target: { value: "google-workspace" } });
  fireEvent.change(screen.getByLabelText("Client ID"), { target: { value: "google-client-id" } });
  fireEvent.change(screen.getByLabelText("Allowed email domains"), { target: { value: "example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Create SSO configuration" }));

  expect(
    await screen.findByText("Google Workspace SSO configuration created. Test the connection before enforcing it."),
  ).toBeInTheDocument();
  expect(adminApi.createSsoConfig).toHaveBeenCalledWith(
    "user-admin",
    expect.objectContaining({
      tenant_id: "tenant-example",
      provider: "google-workspace",
      issuer_url: "https://accounts.google.com",
      client_id: "google-client-id",
      settings: expect.objectContaining({
        enforced: false,
        domains: ["example.com"],
        jit_provisioning: true,
      }),
    }),
    expect.any(Object),
  );
});

test("sso tab creates a WorkOS configuration with the deployment's own keys", async () => {
  const createdConfig = {
    ...cloneData().ssoConfigs[0],
    id: "sso-workos",
    name: "WorkOS",
    protocol: "WORKOS" as const,
    issuer: "",
    enforced: false,
    status: "ready" as const,
    mapped_groups: {},
    workos_organization_id: "org_01JSYNTHETIC",
  };
  const adminApi: AdminConsoleApi = { createSsoConfig: vi.fn(async () => createdConfig) };

  renderAdmin(adminApi);
  selectTab("SSO");
  fireEvent.click(screen.getByRole("button", { name: "Add SSO configuration" }));
  fireEvent.change(screen.getByLabelText("Identity provider preset"), { target: { value: "workos" } });
  const form = screen.getByTestId("sso-create-form");
  // WorkOS has one API host: no issuer, and the API key is required.
  expect(within(form).queryByLabelText("Issuer URL")).not.toBeInTheDocument();
  expect(within(form).getByText(/open Redirects and add this redirect URI/)).toBeInTheDocument();
  fireEvent.change(within(form).getByLabelText("WorkOS client ID"), { target: { value: "client_01JSYNTHETIC" } });
  fireEvent.change(within(form).getByLabelText("Allowed email domains"), { target: { value: "example.com" } });
  expect(screen.getByRole("button", { name: "Create SSO configuration" })).toBeDisabled();
  fireEvent.change(within(form).getByLabelText("WorkOS API key"), { target: { value: "sk_test_synthetic" } });
  fireEvent.change(within(form).getByLabelText("WorkOS organization ID"), { target: { value: " org_01JSYNTHETIC " } });
  fireEvent.click(screen.getByRole("button", { name: "Create SSO configuration" }));

  expect(
    await screen.findByText("WorkOS SSO configuration created. Test the connection before enforcing it."),
  ).toBeInTheDocument();
  expect(adminApi.createSsoConfig).toHaveBeenCalledWith(
    "user-admin",
    expect.objectContaining({
      provider: "workos",
      issuer_url: "",
      client_id: "client_01JSYNTHETIC",
      client_secret: "sk_test_synthetic",
      settings: expect.objectContaining({
        protocol: "WORKOS",
        display_name: "WorkOS",
        workos_organization_id: "org_01JSYNTHETIC",
        group_claim: "roles",
        enforced: false,
        domains: ["example.com"],
      }),
    }),
    expect.any(Object),
  );
  const card = screen.getByText("WorkOS", { selector: "strong" }).closest(".settings-card") as HTMLElement;
  expect(within(card).getByText("WorkOS AuthKit")).toBeInTheDocument();
  expect(within(card).getByText("org_01JSYNTHETIC")).toBeInTheDocument();
  expect(within(card).getByText("WorkOS role mapping")).toBeInTheDocument();
  expect(within(card).getByText(/\/api\/auth\/sso\/sso-workos\/authorize$/)).toBeInTheDocument();
});

test("sso tab saves IdP group mappings through the admin API", async () => {
  const adminApi: AdminConsoleApi = { updateSsoConfig: vi.fn(async () => undefined) };

  renderAdmin(adminApi);
  selectTab("SSO");
  const card = screen.getByText("Microsoft Entra ID", { selector: "strong" }).closest(".settings-card") as HTMLElement;
  fireEvent.click(within(card).getByRole("button", { name: /Add mapping/ }));
  fireEvent.change(within(card).getByLabelText("IdP group value 1"), { target: { value: "legal-team" } });
  fireEvent.change(within(card).getByLabelText("Tenant group for mapping 1"), {
    target: { value: "group-litigation" },
  });
  fireEvent.click(within(card).getByRole("button", { name: "Save mappings" }));

  expect(await screen.findByText("Microsoft Entra ID group mappings saved.")).toBeInTheDocument();
  expect(adminApi.updateSsoConfig).toHaveBeenCalledWith(
    "user-admin",
    "sso-entra",
    { mapped_groups: { "legal-team": "group-litigation" } },
    expect.any(Object),
  );
});

test("sso tab runs a live connection test and renders the result", async () => {
  const adminApi: AdminConsoleApi = {
    testSsoConfig: vi.fn(async () => ({
      status: "ok" as const,
      message: "Discovery document and JWKS fetched.",
      checks: [{ name: "discovery", status: "ok", detail: "openid-configuration loaded" }],
    })),
  };

  renderAdmin(adminApi);
  selectTab("SSO");
  const card = screen.getByText("Microsoft Entra ID", { selector: "strong" }).closest(".settings-card") as HTMLElement;
  fireEvent.click(within(card).getByRole("button", { name: /Test connection/ }));

  expect(await within(card).findByText("Discovery document and JWKS fetched.")).toBeInTheDocument();
  expect(within(card).getByText(/openid-configuration loaded/)).toBeInTheDocument();
  expect(adminApi.testSsoConfig).toHaveBeenCalledWith("user-admin", "sso-entra", expect.any(Object));
});

test("sso tab is read-only when organization policy does not permit management", () => {
  const data = cloneData();
  data.platformSettings = {
    downstream_api_enabled: false,
    require_sso_for_admins: false,
    users_can_create_models: false,
    tenant_admins_can_manage_sso: false,
    tenant_admins_can_create_admins: false,
    default_user_group_enabled: true,
  };

  renderAdmin({}, data);
  selectTab("SSO");

  expect(screen.getByText(/makes SSO configuration read-only/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Add SSO configuration/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Test connection/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Save mappings/ })).not.toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "Enforce Microsoft Entra ID" })).toBeDisabled();
});

test("group API grants stay blocked while service policy withholds downstream access", async () => {
  const data = cloneData();
  data.platformSettings = {
    ...data.platformSettings!,
    downstream_api_enabled: false,
  };

  renderAdmin({}, data);
  selectTab("Groups");
  fireEvent.click(await screen.findByText("Corporate"));
  selectTab("Permissions");

  expect(screen.getByRole("switch", { name: "Can use API" })).toBeDisabled();
  expect(
    screen.getByText("Downstream API access is unavailable under the current service policy."),
  ).toBeInTheDocument();
});

test("policies expose neutral service availability and persist downstream defaults for admins", async () => {
  const data = cloneData();
  data.platformSettings = {
    ...data.platformSettings!,
    downstream_api_enabled: true,
    users_can_create_models: false,
    memory_enabled: false,
  };
  const defaultGroup = data.groups.find((group) => group.default_group)!;
  const updateGroup = vi.fn(async (_actorId: string, _groupId: string, patch: { permissions?: Record<string, boolean> }) => ({
    ...defaultGroup,
    permissions: patch.permissions ?? defaultGroup.permissions,
  }));

  renderAdmin({ updateGroup }, data);
  selectTab("Policies");

  expect(screen.getByRole("heading", { name: "Policy Controls" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Personal Data Protection" })).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Expand panel" })).toHaveLength(3);
  expandPanel("Policy Controls");
  expect(screen.getByText(/apply to everyone in the protected Default Users group/)).toBeInTheDocument();
  // Read-only service facts are not listed as rows; only an active limit is noted.
  expect(screen.queryByText("Admin sign-in policy")).not.toBeInTheDocument();
  expect(screen.queryByText("New model defaults")).not.toBeInTheDocument();
  expect(screen.getByText(/Service policy: Administrator accounts are created by your service team\./)).toBeInTheDocument();
  expect(screen.queryByText(/Administrators must sign in with SSO/)).not.toBeInTheDocument();

  const apiDefault = screen.getByRole("switch", { name: "Default users can use downstream API" });
  expect(apiDefault).not.toBeDisabled();
  fireEvent.click(apiDefault);
  await waitFor(() =>
    expect(updateGroup).toHaveBeenCalledWith(
      "user-admin",
      defaultGroup.id,
      expect.objectContaining({ permissions: expect.objectContaining({ api_access: true }) }),
      expect.any(Object),
    ),
  );
  expect(await screen.findByText("Default user policy saved.")).toBeInTheDocument();

  expect(screen.getByRole("switch", { name: "Default users can build agents" })).toBeDisabled();
  expect(screen.getByRole("switch", { name: "Default users can use memory" })).toBeDisabled();
  expect(screen.getByRole("heading", { name: "Memory governance" })).toBeInTheDocument();
  expandPanel("Memory governance");
  expect(screen.getByText(/personalization memory is unavailable under the current service policy/i)).toBeInTheDocument();
  expect(document.body).not.toHaveTextContent(/platform owner/i);
});

test("every policy panel is collapsed by default when memory is available", () => {
  const data = cloneData();
  data.platformSettings = { ...data.platformSettings!, memory_enabled: true };
  data.memoryPolicy = {
    tenant_id: data.currentTenant.id,
    enabled: true,
    auto_capture_enabled: true,
    retention_days: 365,
    max_memories_per_user: 200,
    excluded_kinds: [],
    updated_at: "2026-08-03T00:00:00Z",
  };

  renderAdmin({}, data);
  selectTab("Policies");

  expect(screen.getByRole("heading", { name: "Policy Controls" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Personalization Memory" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Memory by User" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Personal Data Protection" })).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Expand panel" })).toHaveLength(4);
  expect(screen.queryByText(/apply to everyone in the protected Default Users group/)).not.toBeInTheDocument();
  expect(screen.queryByRole("switch", { name: "Memory for this organization" })).not.toBeInTheDocument();
  expect(screen.queryByText("No memories stored yet")).not.toBeInTheDocument();
});

test("audit groups retention schedules and tags outside prompt activity", async () => {
  const policy = {
    tenant_id: "tenant-synthetic",
    enabled: false,
    chat_retention_days: 0,
    retention_basis: "last_activity" as const,
    action: "purge" as const,
    grace_days: 0,
    notify_admins: false,
    mcp_tagging_enabled: false,
    attachment_tagging_enabled: false,
    subject_tagging_enabled: false,
    external_tags_enabled: false,
    rules: [],
    updated_at: "",
  };
  const getRetentionPolicy = vi.fn(async () => policy);
  const updateRetentionPolicy = vi.fn(
    async (
      _actorId: string,
      patch: { mcp_tagging_enabled?: boolean; attachment_tagging_enabled?: boolean },
    ) => ({ ...policy, ...patch }),
  );
  const listRetentionThreads = vi.fn(async () => [
    {
      thread_id: "thread-box-1",
      title: "Box contract review",
      owner_user_id: "user-jane",
      tags: [
        {
          id: "tag-1",
          tenant_id: "tenant-synthetic",
          thread_id: "thread-box-1",
          namespace: "mcp",
          key: "tool-box",
          value: "Box",
          source: "auto" as const,
          applied_at: "2026-08-16T00:00:00Z",
        },
      ],
    },
    {
      thread_id: "thread-plain-1",
      title: "Untagged research chat",
      owner_user_id: "user-jane",
      archived: true,
      tags: [],
    },
  ]);

  renderAdmin({ getRetentionPolicy, updateRetentionPolicy, listRetentionThreads });
  selectTab("Policies");
  expect(screen.queryByRole("heading", { name: "Data Retention" })).not.toBeInTheDocument();
  selectTab("Audit");
  expandPanel("Data Retention");
  fireEvent.click(screen.getByRole("button", { name: "Tags and holds" }));
  expect(await screen.findByText("Box contract review")).toBeInTheDocument();
  expect(screen.getByText("mcp: tool-box / Box")).toBeInTheDocument();
  // Untagged chats list too — batch actions must cover every conversation.
  expect(screen.getByText("Untagged research chat")).toBeInTheDocument();
  expect(screen.getByText("archived")).toBeInTheDocument();
  // The branded search description explains the field before the short placeholder.
  expect(screen.getByText("Conversation finder")).toBeInTheDocument();
  expect(
    screen.getByText("Search chat titles, owners, tags, or client/matter numbers."),
  ).toBeInTheDocument();
  expect(screen.getByPlaceholderText("Start typing to filter chats")).toBeInTheDocument();
  // The search box and namespace filter narrow the bounded list.
  fireEvent.change(screen.getByRole("searchbox", { name: "Search chats and tags" }), {
    target: { value: "box" },
  });
  expect(screen.queryByText("Untagged research chat")).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search chats and tags" }), {
    target: { value: "" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "Filter by tag type" }), {
    target: { value: "untagged" },
  });
  expect(screen.queryByText("Box contract review")).not.toBeInTheDocument();
  expect(screen.getByText("Untagged research chat")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox", { name: "Filter by tag type" }), {
    target: { value: "all" },
  });

  fireEvent.click(screen.getByRole("button", { name: "Schedule and rules" }));
  const toggle = screen.getByRole("switch", { name: "Tag chats that use MCP connections" });
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(updateRetentionPolicy).toHaveBeenCalledWith(
      "user-admin",
      { mcp_tagging_enabled: true },
      expect.any(Object),
    ),
  );
  expect(await screen.findByText("Retention policy saved.")).toBeInTheDocument();

  const uploadsToggle = screen.getByRole("switch", { name: "Tag chats with file uploads" });
  fireEvent.click(uploadsToggle);
  await waitFor(() =>
    expect(updateRetentionPolicy).toHaveBeenCalledWith(
      "user-admin",
      { attachment_tagging_enabled: true },
      expect.any(Object),
    ),
  );

  const subjectToggle = screen.getByRole("switch", { name: "Tag chats by subject" });
  fireEvent.click(subjectToggle);
  await waitFor(() =>
    expect(updateRetentionPolicy).toHaveBeenCalledWith(
      "user-admin",
      { subject_tagging_enabled: true },
      expect.any(Object),
    ),
  );
});

test("data retention rows preview the full conversation and batch delete with confirm", async () => {
  const policy = {
    tenant_id: "tenant-synthetic",
    enabled: false,
    chat_retention_days: 0,
    retention_basis: "last_activity" as const,
    action: "purge" as const,
    grace_days: 0,
    notify_admins: false,
    mcp_tagging_enabled: true,
    attachment_tagging_enabled: false,
    subject_tagging_enabled: false,
    external_tags_enabled: false,
    rules: [],
    updated_at: "",
  };
  const tag = (threadId: string) => ({
    id: `tag-${threadId}`,
    tenant_id: "tenant-synthetic",
    thread_id: threadId,
    namespace: "mcp",
    key: "tool-box",
    value: "Box",
    source: "auto" as const,
    applied_at: "2026-08-16T00:00:00Z",
  });
  const getRetentionPolicy = vi.fn(async () => policy);
  const listRetentionThreads = vi.fn(async () => [
    { thread_id: "thread-box-1", title: "Box contract review", owner_user_id: "user-jane", tags: [tag("thread-box-1")] },
    { thread_id: "thread-box-2", title: "Box billing", owner_user_id: "user-jane", tags: [tag("thread-box-2")] },
  ]);
  const listThreadPromptActivity = vi.fn(async (_actorId: string, threadId: string) => [
    {
      id: "p2",
      user_id: "user-jane",
      user_name: "Jane",
      user_email: "jane@example.test",
      thread_id: threadId,
      thread_title: "Box contract review",
      model_id: "model-synthetic",
      content: "Second question",
      created_at: "10:05 AM",
      alert_count: 0,
      response_content: "Second answer",
    },
    {
      id: "p1",
      user_id: "user-jane",
      user_name: "Jane",
      user_email: "jane@example.test",
      thread_id: threadId,
      thread_title: "Box contract review",
      model_id: "model-synthetic",
      content: "First question",
      created_at: "10:00 AM",
      alert_count: 0,
      response_content: "First answer",
    },
  ]);
  const runRetentionBatch = vi.fn(async () => ({
    action: "delete",
    requested: 2,
    disposed: 1,
    skipped_held: 1,
    skipped_missing: 0,
  }));

  renderAdmin({ getRetentionPolicy, listRetentionThreads, listThreadPromptActivity, runRetentionBatch });
  selectTab("Audit");
  expandPanel("Data Retention");
  fireEvent.click(screen.getByRole("button", { name: "Tags and holds" }));

  fireEvent.click(
    await screen.findByRole("button", { name: "Preview the full conversation: Box contract review" }),
  );
  expect(await screen.findByRole("dialog", { name: "Tagged conversation" })).toBeInTheDocument();
  expect(await screen.findByText("First question")).toBeInTheDocument();
  expect(screen.getByText("Second answer")).toBeInTheDocument();
  expect(screen.getByText(/2 exchanges in this conversation, oldest first\./)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Close conversation preview" }));

  fireEvent.click(screen.getByRole("checkbox", { name: "Select all listed chats" }));
  fireEvent.click(screen.getByRole("button", { name: /Delete selected/ }));
  expect(screen.getByText(/This cannot be undone/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Yes, delete/ }));
  await waitFor(() =>
    expect(runRetentionBatch).toHaveBeenCalledWith(
      "user-admin",
      { action: "delete", thread_ids: ["thread-box-1", "thread-box-2"] },
      expect.any(Object),
    ),
  );
  expect(
    await screen.findByText("Deleted 1 chat. 1 under an active legal hold was skipped."),
  ).toBeInTheDocument();
});

test("admin documentation lists narrated walkthroughs for every console tab", async () => {
  renderAdmin({});
  fireEvent.click(screen.getByRole("button", { name: "Documentation" }));

  expect(await screen.findByRole("dialog", { name: "Admin console documentation" })).toBeInTheDocument();
  for (const title of [
    "Approve access and finish sign-in",
    "Review feedback and reported issues",
    "Users and accounts",
    "Groups and permissions",
    "Tenant model access",
    "Review model requests and explain access",
    "Response actions and Library connections",
    "Manage workspace connectors",
    "Tenant SSO and provisioning",
    "Tenant analytics",
    "Policies and memory governance",
    "Protect personal data",
    "Build training datasets from ratings and corrections",
    "Tenant audit",
    "Alerts and delivery",
    "Data retention and tagging",
    "Work reported problems in Reports",
    "Wall off documents and read file properties",
  ]) {
    expect(screen.getByRole("button", { name: `Watch ${title}` })).toBeInTheDocument();
  }
  expect(screen.getAllByText(/guided video$/)).toHaveLength(18);

  const guidePdf = screen.getByRole("link", { name: /Administrator guide \(PDF\)/ });
  expect(guidePdf).toHaveAttribute("href", "/docs/aperture-admin-guide.pdf");
  expect(guidePdf).toHaveAttribute("download");

  fireEvent.click(screen.getByRole("button", { name: "Watch Tenant SSO and provisioning" }));
  expect(screen.getByRole("dialog", { name: "Tenant SSO and provisioning video" })).toBeInTheDocument();
  expect(screen.getByTestId("remotion-player")).toHaveAttribute("data-audio-src", "training/admin/admin-sso.mp3");
  expect(screen.getByText("Voiceover, captions, and highlights use the same timeline.")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Step by step" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Back to documentation videos" }));
  fireEvent.click(screen.getByRole("button", { name: "Watch Policies and memory governance" }));
  expect(screen.getByRole("dialog", { name: "Policies and memory governance video" })).toBeInTheDocument();
  expect(screen.getByTestId("remotion-player")).toHaveAttribute("data-audio-src", "training/admin/admin-policies.mp3");
  expect(screen.getByText(/its sections start collapsed/i)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Back to documentation videos" }));
  fireEvent.click(screen.getByRole("button", { name: "Close documentation" }));
  expect(screen.queryByRole("dialog", { name: "Admin console documentation" })).not.toBeInTheDocument();
});

function renderModelRequests(count: number, respond: (url: string) => Response) {
  const pending: AdminModelAccessRequestView = {
    request: { id: "mar-1", tenant_id: sampleData.currentTenant.id, user_id: "user-jane", model_id: "frontier", status: "pending" },
    requester_display_name: "Jane Smith",
    requester_email: "jane.smith@example.com",
    requester_group_ids: [sampleData.groups[0].id],
    model_name: "Frontier",
    model_provider_name: "Example Provider",
    eligible_group_ids: [sampleData.groups[0].id],
    can_grant_new_group: true,
    decision: { allowed: false, usable: false, reason_code: "group_grant", reason: "Not granted.", grant_group_ids: [] },
  } as AdminModelAccessRequestView;
  vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/api/admin/model-access-requests?")) {
      return new Response(JSON.stringify([pending]), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return respond(url);
  });
  const seen = { count: null as number | null | undefined };
  function Harness() {
    const [data, setData] = useState<BootstrapData>(() => ({ ...cloneData(), modelAccessRequestCount: count }));
    seen.count = data.modelAccessRequestCount;
    return <AdminConsole data={data} onDataChange={setData} adminApi={{}} />;
  }
  render(<Harness />);
  selectTab("Model Access");
  return seen;
}

test("resolving a model access request lowers the waiting count", async () => {
  const seen = renderModelRequests(2, () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));
  fireEvent.click(await screen.findByRole("button", { name: "Decline" }));
  await waitFor(() => expect(seen.count).toBe(1));
});

test("the waiting count never drops below zero", async () => {
  const seen = renderModelRequests(0, () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));
  fireEvent.click(await screen.findByRole("button", { name: "Decline" }));
  expect(await screen.findByText("Declined the request from Jane Smith.")).toBeInTheDocument();
  expect(seen.count).toBe(0);
});

test("a request the server refuses to resolve stays in the waiting count", async () => {
  const seen = renderModelRequests(2, () => new Response(JSON.stringify({ detail: "Already resolved." }), { status: 409, headers: { "Content-Type": "application/json" } }));
  fireEvent.click(await screen.findByRole("button", { name: "Decline" }));
  expect(await screen.findByText("Already resolved.")).toBeInTheDocument();
  expect(seen.count).toBe(2);
});

function renderAdmin(adminApi: AdminConsoleApi, initialData = cloneData(), connectorApi?: ConnectorsPanelApi) {
  function Harness() {
    const [data, setData] = useState<BootstrapData>(() => initialData);
    return <AdminConsole data={data} onDataChange={setData} adminApi={adminApi} connectorApi={connectorApi} />;
  }

  return render(<Harness />);
}

/** Ticks people in a section's user filter, then closes it. */
function pickFilterUsers(filter: string, ...names: string[]) {
  fireEvent.click(screen.getByRole("button", { name: filter }));
  const panel = screen.getByRole("dialog", { name: filter });
  for (const name of names) fireEvent.click(within(panel).getByRole("checkbox", { name }));
  fireEvent.click(within(panel).getByRole("button", { name: "Done" }));
}

/** The names a section's user filter offers. */
function filterUserNames(filter: string) {
  fireEvent.click(screen.getByRole("button", { name: filter }));
  const panel = screen.getByRole("dialog", { name: filter });
  const names = within(panel)
    .getAllByRole("checkbox")
    .map((box) => box.closest("label")?.textContent ?? "");
  fireEvent.click(within(panel).getByRole("button", { name: "Done" }));
  return names;
}

function selectTab(name: string, options: { last?: boolean } = {}) {
  const tabs = screen.getAllByRole("tab", { name });
  const tab = options.last ? tabs[tabs.length - 1] : tabs[0];
  fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
  fireEvent.click(tab);
}

function expandPanel(title: string) {
  const heading = screen.getByRole("heading", { name: title });
  const panel = heading.closest(".panel") as HTMLElement;
  const toggle = within(panel).queryByRole("button", { name: "Expand panel" });
  if (toggle) fireEvent.click(toggle);
}

function cloneData(): BootstrapData {
  return structuredClone(sampleData) as BootstrapData;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

test("admin sets a temporary password for a regular user but not for peers", async () => {
  const resetUserPassword = vi.fn().mockResolvedValue(undefined);
  renderAdmin({ resetUserPassword });

  // data.me is Alex Morgan (TENANT_ADMIN): peer-administrator actions stay off-limits.
  const peerRow = screen.getByText("Drew Parker").closest("tr")!;
  expect(within(peerRow).getByRole("button", { name: /Password/ })).toBeDisabled();
  expect(within(peerRow).getByRole("button", { name: /Password/ })).toHaveAttribute(
    "data-tooltip",
    "Administrator password resets are managed outside this console",
  );

  const userRow = screen.getByText("Jane Smith").closest("tr")!;
  fireEvent.click(within(userRow).getByRole("button", { name: /Password/ }));

  const dialog = screen.getByRole("dialog", { name: /Set a password for Jane Smith/ });
  fireEvent.click(within(dialog).getByRole("button", { name: /Generate/ }));
  const passwordInput = within(dialog).getByPlaceholderText("At least 12 characters") as HTMLInputElement;
  expect(passwordInput.value.length).toBeGreaterThanOrEqual(12);
  fireEvent.change(passwordInput, { target: { value: "starter-password-123" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Set password" }));

  await screen.findByText(/Password set for Jane Smith/);
  expect(resetUserPassword).toHaveBeenCalledTimes(1);
  const [actorId, targetId, payload] = resetUserPassword.mock.calls[0];
  expect(actorId).toBe(sampleData.me.id);
  expect(targetId).toBe(sampleData.users.find((user) => user.display_name === "Jane Smith")!.id);
  expect(payload).toEqual({ password: "starter-password-123", temporary: true });
  expect(within(dialog).getByRole("button", { name: /Copy/ })).toBeInTheDocument();
});

test("alerts tab shows honest unconfigured email status and creates a rule from the template", async () => {
  const createAlertRule = vi.fn(async () => undefined);
  const adminApi: AdminConsoleApi = {
    listAlertRules: vi.fn(async () => []),
    createAlertRule,
    updateAlertRule: vi.fn(async () => undefined),
    deleteAlertRule: vi.fn(async () => undefined),
    listAlertNotifications: vi.fn(async () => []),
    getAlertEmailStatus: vi.fn(async () => ({
      configured: false,
      from_address: "",
      message:
        "Email delivery is not configured. Alerts are still logged in-app; email delivery configuration is managed at the service level.",
    })),
  };

  renderAdmin(adminApi);
  selectTab("Alerts");

  expect(await screen.findByText("Email not configured")).toBeInTheDocument();
  expect(screen.getByText(/Alerts are still logged in-app/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: /Suspicious-activity template/ }));
  expect(screen.getByLabelText("Action patterns")).toHaveValue("security.*");
  fireEvent.change(screen.getByLabelText("Email recipients"), { target: { value: "soc@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Create Rule" }));

  await waitFor(() => expect(createAlertRule).toHaveBeenCalled());
  expect(createAlertRule).toHaveBeenCalledWith(
    "user-admin",
    expect.objectContaining({
      name: "Suspicious activity",
      action_patterns: ["security.*"],
      min_severity: "warning",
      recipients: ["soc@example.com"],
    }),
    expect.any(Object),
  );
});

test("alert deliveries render real failure detail with an honest status pill", async () => {
  const adminApi: AdminConsoleApi = {
    listAlertRules: vi.fn(async () => []),
    createAlertRule: vi.fn(async () => undefined),
    updateAlertRule: vi.fn(async () => undefined),
    deleteAlertRule: vi.fn(async () => undefined),
    listAlertNotifications: vi.fn(async () => [
      {
        id: "alertnotif-1",
        rule_id: "alertrule-1",
        rule_name: "Suspicious activity",
        scope: "tenant",
        tenant_id: "tenant-example",
        event_id: "audit-1",
        event_action: "security.prompt_flagged",
        event_severity: "critical",
        actor_id: "user-jane",
        actor_name: "Jane Smith",
        summary: "PROMPT_FLAGGED · prompt-1",
        matched_count: 1,
        recipients: ["soc@example.com"],
        status: "failed",
        status_detail: "Connection refused by smtp.example.com",
        attempts: 5,
        created_at: "2026-07-15T10:00:00+00:00",
        delivered_at: null,
      },
    ]),
    getAlertEmailStatus: vi.fn(async () => ({ configured: true, from_address: "alerts@example.com", message: "ok" })),
  };

  renderAdmin(adminApi);
  selectTab("Alerts");

  expect(await screen.findByText("failed")).toBeInTheDocument();
  expect(screen.getByText(/Connection refused by smtp.example.com/)).toBeInTheDocument();
  expect(screen.getByText(/5 attempts/)).toBeInTheDocument();
});

test("audit trail severity pills carry reasons and the severity filter narrows rows", async () => {
  const adminApi: AdminConsoleApi = {
    listAuditEvents: vi.fn(async () => [
      {
        id: "audit-critical",
        tenant_id: "tenant-example",
        actor_id: "user-admin",
        actor_name: "Alex Admin",
        actor_role: "TENANT_ADMIN",
        action: "admin.user_deleted",
        action_type: "USER_DELETED",
        target: "user-x",
        target_type: "user",
        target_name: "Departed User",
        detail: "",
        created_at: "2026-07-15T10:00:00+00:00",
        redacted: true,
        metadata: {},
        severity: "critical",
        severity_reason: "A user account was permanently deleted.",
      },
      {
        id: "audit-info",
        tenant_id: "tenant-example",
        actor_id: "user-jane",
        actor_name: "Jane Smith",
        actor_role: "USER",
        action: "chat.thread_saved",
        action_type: "THREAD_SAVED",
        target: "thread-1",
        target_type: "chat",
        target_name: "Weekly sync",
        detail: "",
        created_at: "2026-07-15T09:00:00+00:00",
        redacted: true,
        metadata: {},
        severity: "info",
        severity_reason: "No elevated rule matched; routine activity.",
      },
    ]),
  };

  const { container } = renderAdmin(adminApi);
  selectTab("Audit");

  expandPanel("Audit Trail");
  expect(await screen.findByText("USER_DELETED")).toBeInTheDocument();
  expect(screen.getByText("THREAD_SAVED")).toBeInTheDocument();
  const reasonPill = container.querySelector(
    '.audit-severity-pill[data-tooltip="A user account was permanently deleted."]',
  );
  expect(reasonPill).not.toBeNull();

  fireEvent.change(screen.getByLabelText("Filter audit events by severity"), {
    target: { value: "critical" },
  });
  expect(screen.getByText("USER_DELETED")).toBeInTheDocument();
  expect(screen.queryByText("THREAD_SAVED")).not.toBeInTheDocument();
  expect(screen.getByText("1 of 2 events")).toBeInTheDocument();
});

test("user usage panel renders honest token dashes and never lists platform owners", async () => {
  const adminApi: AdminConsoleApi = {
    getUsageSummary: vi.fn(async () => ({
      totals: {
        messages: 3,
        prompt_tokens: null,
        completion_tokens: null,
        total_tokens: null,
        active_users: 2,
        models_used: 1,
        tokens_reported_messages: 0,
      },
      by_user: [
        {
          user_id: "user-jane",
          user_name: "Jane Smith",
          user_role: "USER",
          message_count: 2,
          prompt_tokens: null,
          completion_tokens: null,
          total_tokens: null,
          model_count: 1,
          surfaces: ["chat"],
          last_active_at: "2026-07-15T10:00:00+00:00",
        },
      ],
      by_model: [
        {
          model_id: "gpt-4o-mini",
          provider_name: "Azure OpenAI",
          message_count: 3,
          prompt_tokens: null,
          completion_tokens: null,
          total_tokens: null,
          user_count: 2,
          last_used_at: "2026-07-15T10:00:00+00:00",
        },
      ],
      by_day: [{ date: "2026-07-15", message_count: 3, total_tokens: null }],
      by_surface: [{ surface: "chat", message_count: 3 }],
      backfilled_record_count: 0,
    })),
    listUsageRecords: vi.fn(async () => []),
  };

  const data = cloneData();
  renderAdmin(adminApi, data);
  selectTab("Analytics");

  expandPanel("User Usage");
  expect(await screen.findByText("Usage by user")).toBeInTheDocument();
  const totalTokensTile = screen.getByText("Total tokens").closest(".feedback-summary-card")!;
  expect(within(totalTokensTile as HTMLElement).getByText("—")).toBeInTheDocument();
  expect(
    within(totalTokensTile as HTMLElement).getByText("0 of 3 messages reported tokens"),
  ).toBeInTheDocument();

  const usageFilterNames = filterUserNames("Usage filter user");
  const ownerNames = data.users
    .filter((user) => user.role === "PLATFORM_OWNER")
    .map((user) => user.display_name);
  for (const ownerName of ownerNames) {
    expect(usageFilterNames).not.toContain(ownerName);
  }
});

test("analytics shows the tenant daily token budget read-only", async () => {
  const fetchMock = vi.mocked(globalThis.fetch);
  const offlineResponse = () =>
    new Response(JSON.stringify({ error: "offline" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  fetchMock.mockImplementation(async (input) => {
    if (String(input).endsWith("/api/admin/usage-budget")) {
      return new Response(
        JSON.stringify({
          tenant_id: "tenant-example",
          budget_unit: "tokens",
          budget_period: "day",
          limit_value: 0,
          daily_token_limit: 0,
          spend_limit_nanos: 0,
          updated_at: "2026-07-20T00:00:00+00:00",
          updated_by: "user-owner",
          usage_date: "2026-07-20",
          period_start: "2026-07-20",
          period_end: "2026-07-20",
          reported_tokens: 4321,
          reported_tokens_overflowed: false,
          reported_cost_nanos: 0,
          reported_cost_usd: 0,
          reported_cost_overflowed: false,
          metered_completions: 5,
          unmetered_completions: 3,
          cost_metered_completions: 0,
          cost_unmetered_completions: 8,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return offlineResponse();
  });

  try {
    renderAdmin({});
    selectTab("Analytics");

    expect(await screen.findByText("Workspace Usage Budget")).toBeInTheDocument();
    expandPanel("Workspace Usage Budget");
    expect(await screen.findByText("Unlimited")).toBeInTheDocument();
    expect(screen.getByText("4,321")).toBeInTheDocument();
    expect(screen.getByText("UTC 2026-07-20 – 2026-07-20.")).toBeInTheDocument();

    // Metered and unmetered completions stay distinct values.
    const meteredCard = screen.getByText("Reported completions").closest(".feedback-summary-card") as HTMLElement;
    expect(within(meteredCard).getByText("5")).toBeInTheDocument();
    const unmeteredCard = screen
      .getByText("Unreported completions")
      .closest(".feedback-summary-card") as HTMLElement;
    expect(within(unmeteredCard).getByText("3")).toBeInTheDocument();

    // Read-only for organization admins: honest service-policy status, no edit input.
    expect(screen.getByText(/managed at the service level/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Token budget limit")).not.toBeInTheDocument();
  } finally {
    // Restore the suite's hermetic offline default for any later tests.
    fetchMock.mockImplementation(async () => offlineResponse());
  }
});

test("token allocations panel manages per-user and per-group daily caps", async () => {
  const fetchMock = vi.mocked(globalThis.fetch);
  const putRequests: unknown[] = [];
  let allocations = [
    {
      principal_type: "group",
      principal_id: "group-litigation",
      display_name: "Litigation",
      budget_period: "day",
      daily_token_limit: 40000,
      period_start: "2026-07-21",
      period_end: "2026-07-21",
      reported_tokens: 40000,
      metered_completions: 12,
      updated_at: "2026-07-21T00:00:00+00:00",
      updated_by: "user-admin",
    },
  ];
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    const method = (init as RequestInit | undefined)?.method ?? "GET";
    if (url.endsWith("/api/admin/usage-allocations") && method === "GET") {
      return new Response(
        JSON.stringify({
          usage_date: "2026-07-21",
          budget_unit: "tokens",
          budget_period: "day",
          limit_value: 50000,
          daily_token_limit: 50000,
          allocations,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.endsWith("/api/admin/usage-allocations") && method === "PUT") {
      const body = JSON.parse(String((init as RequestInit).body));
      putRequests.push(body);
      allocations = [
        ...allocations,
        {
          principal_type: body.principal_type,
          principal_id: body.principal_id,
          display_name: body.principal_id,
          budget_period: body.budget_period,
          daily_token_limit: body.daily_token_limit,
          period_start: "2026-07-21",
          period_end: "2026-07-21",
          reported_tokens: 0,
          metered_completions: 0,
          updated_at: "2026-07-21T00:00:00+00:00",
          updated_by: "user-admin",
        },
      ];
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/api/admin/usage-allocations/group/group-litigation") && method === "DELETE") {
      allocations = allocations.filter((row) => row.principal_id !== "group-litigation");
      return new Response(JSON.stringify({ removed: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ error: "offline" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  });

  try {
    renderAdmin({});
    selectTab("Analytics");

    // The exhausted group meter shows honest numbers against its cap.
    expect(await screen.findByText("Token Allocations")).toBeInTheDocument();
    expandPanel("Token Allocations");
    expect(await screen.findByText("Litigation")).toBeInTheDocument();
    expect(screen.getByText(/40,000 \/ 40,000/)).toBeInTheDocument();

    // Oversubscription is impossible here (40k < 50k ceiling): no warning.
    expect(screen.queryByText(/more than the/)).not.toBeInTheDocument();

    // Add a user cap.
    const picker = screen.getByLabelText("Allocation principal");
    const userOption = within(picker).getAllByRole("option").find((option) =>
      option.textContent?.startsWith("User ·"),
    ) as HTMLOptionElement;
    fireEvent.change(picker, { target: { value: userOption.value } });
    fireEvent.change(screen.getByLabelText("Token cap"), { target: { value: "1500" } });
    fireEvent.click(screen.getByRole("button", { name: "Set cap" }));
    await waitFor(() => expect(putRequests).toHaveLength(1));
    expect(putRequests[0]).toMatchObject({
      daily_token_limit: 1500,
      budget_period: "day",
      principal_type: "user",
    });

    // Remove the group cap.
    fireEvent.click(screen.getByRole("button", { name: "Remove allocation for Litigation" }));
    await waitFor(() => expect(screen.queryByText("Litigation")).not.toBeInTheDocument());
  } finally {
    fetchMock.mockReset();
  }
});

/** One admin usage request the console sent: method, path, and the tenant it named. */
type UsageRequest = { method: string; path: string; tenant: string | undefined };

/** Answers the admin usage routes the way the API scopes them: a platform owner
 * must name a tenant with X-Aperture-Tenant, a tenant admin is pinned to its own. */
function mockScopedUsageApi(requests: UsageRequest[]) {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    const request = init as RequestInit | undefined;
    const method = request?.method ?? "GET";
    const tenant = (request?.headers as Record<string, string> | undefined)?.["X-Aperture-Tenant"];
    if (!url.pathname.startsWith("/api/admin/usage-")) return json({ error: "offline" }, 503);
    requests.push({ method, path: url.pathname, tenant });
    if (url.pathname.endsWith("/usage-budget") || url.pathname.endsWith("/usage-allocations")) {
      if (method === "GET" && tenant !== "example") {
        return json({ detail: "Platform-owner usage requests require an explicit tenant scope." }, 400);
      }
    }
    if (url.pathname.endsWith("/usage-budget")) {
      return json({
        tenant_id: "tenant-example",
        budget_unit: "tokens",
        budget_period: "day",
        limit_value: 9000,
        daily_token_limit: 9000,
        spend_limit_nanos: 0,
        updated_at: "2026-07-20T00:00:00+00:00",
        updated_by: "user-owner",
        usage_date: "2026-07-20",
        period_start: "2026-07-20",
        period_end: "2026-07-20",
        reported_tokens: 4321,
        reported_tokens_overflowed: false,
        reported_cost_nanos: 0,
        reported_cost_usd: 0,
        reported_cost_overflowed: false,
        metered_completions: 5,
        unmetered_completions: 3,
        cost_metered_completions: 0,
        cost_unmetered_completions: 8,
      });
    }
    if (method === "GET") {
      return json({
        usage_date: "2026-07-20",
        budget_unit: "tokens",
        budget_period: "day",
        limit_value: 9000,
        daily_token_limit: 9000,
        allocations: [
          {
            principal_type: "group",
            principal_id: "group-litigation",
            display_name: "Litigation",
            budget_period: "day",
            daily_token_limit: 4000,
            period_start: "2026-07-20",
            period_end: "2026-07-20",
            reported_tokens: 100,
            metered_completions: 1,
            updated_at: "2026-07-20T00:00:00+00:00",
            updated_by: "user-owner",
          },
        ],
      });
    }
    return json({ removed: true });
  });
}

function platformOwnerData(): BootstrapData {
  const data = cloneData();
  const owner = data.users.find((user) => user.role === "PLATFORM_OWNER");
  if (!owner) throw new Error("sample data has no platform owner");
  data.me = owner;
  return data;
}

test("the platform owner's Analytics reads the budget of the tenant it previews", async () => {
  const requests: UsageRequest[] = [];
  mockScopedUsageApi(requests);
  try {
    renderAdmin({}, platformOwnerData());
    selectTab("Analytics");

    expandPanel("Workspace Usage Budget");
    expect(await screen.findByText("9,000 tokens")).toBeInTheDocument();
    expect(screen.getByText("4,321")).toBeInTheDocument();
    expect(screen.queryByText("Budget state could not be loaded")).not.toBeInTheDocument();

    expandPanel("Token Allocations");
    expect(await screen.findByText("Litigation")).toBeInTheDocument();
    const picker = screen.getByLabelText("Allocation principal");
    const userOption = within(picker).getAllByRole("option").find((option) =>
      option.textContent?.startsWith("User ·"),
    ) as HTMLOptionElement;
    fireEvent.change(picker, { target: { value: userOption.value } });
    fireEvent.change(screen.getByLabelText("Token cap"), { target: { value: "1500" } });
    fireEvent.click(screen.getByRole("button", { name: "Set cap" }));
    await waitFor(() => expect(requests.some((request) => request.method === "PUT")).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Remove allocation for Litigation" }));
    await waitFor(() => expect(requests.some((request) => request.method === "DELETE")).toBe(true));

    expect(requests.length).toBeGreaterThanOrEqual(4);
    for (const request of requests) expect(request).toMatchObject({ tenant: "example" });
  } finally {
    vi.mocked(globalThis.fetch).mockReset();
  }
});

test("a tenant admin's Analytics budget requests name no tenant", async () => {
  const requests: UsageRequest[] = [];
  mockScopedUsageApi(requests);
  try {
    renderAdmin({});
    selectTab("Analytics");

    expandPanel("Workspace Usage Budget");
    await waitFor(() =>
      expect(requests.map((request) => request.path)).toEqual(
        expect.arrayContaining(["/api/admin/usage-budget", "/api/admin/usage-allocations"]),
      ),
    );
    for (const request of requests) expect(request.tenant).toBeUndefined();
  } finally {
    vi.mocked(globalThis.fetch).mockReset();
  }
});

function ownerWithoutTenantData(): BootstrapData {
  // Several organizations: the server names no tenant for the owner, and the
  // bundled sample tenant only stands in for branding.
  return { ...platformOwnerData(), noTenantInScope: true };
}

test("an owner with no organization in scope reads no budget and is told why in plain words", async () => {
  const requests: UsageRequest[] = [];
  mockScopedUsageApi(requests);
  try {
    renderAdmin({}, ownerWithoutTenantData());
    selectTab("Analytics");

    expandPanel("Workspace Usage Budget");
    expandPanel("Token Allocations");
    expect(await screen.findAllByText("No single organization to show")).toHaveLength(2);
    expect(screen.queryByText("Budget state could not be loaded")).not.toBeInTheDocument();
    expect(screen.queryByText(/Unknown tenant slug/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Set cap" })).not.toBeInTheDocument();
    expect(requests).toEqual([]);
  } finally {
    vi.mocked(globalThis.fetch).mockReset();
  }
});

test("an owner's new alert rule names the organization it previews, and none without one", async () => {
  const createAlertRule = vi.fn(async () => undefined);
  const adminApi: AdminConsoleApi = {
    listAlertRules: vi.fn(async () => []),
    createAlertRule,
    updateAlertRule: vi.fn(async () => undefined),
    deleteAlertRule: vi.fn(async () => undefined),
    listAlertNotifications: vi.fn(async () => []),
  };
  const createFrom = async (data: BootstrapData) => {
    const view = renderAdmin(adminApi, data);
    selectTab("Alerts");
    fireEvent.click(await screen.findByRole("button", { name: /Suspicious-activity template/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create Rule" }));
    await waitFor(() => expect(createAlertRule).toHaveBeenCalled());
    view.unmount();
    const context = (createAlertRule.mock.calls[0] as unknown[])[2];
    createAlertRule.mockClear();
    return context;
  };

  expect(await createFrom(platformOwnerData())).toMatchObject({ tenantSlug: "example" });
  expect(await createFrom(ownerWithoutTenantData())).toMatchObject({ tenantSlug: undefined });
  expect(await createFrom(cloneData())).toMatchObject({ tenantSlug: undefined });
});

test("an owner with no organization in scope never sends the sample organization as a new user's tenant", async () => {
  const createUser = vi.fn(async () => undefined);
  renderAdmin({ createUser }, ownerWithoutTenantData());
  fireEvent.click(screen.getByRole("button", { name: "Add User" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Taylor New" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "taylor.new@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Create Account" }));

  await waitFor(() => expect(createUser).toHaveBeenCalled());
  const payload = (createUser.mock.calls[0] as unknown[])[1] as { tenant_id?: string };
  expect(payload.tenant_id).toBeUndefined();
});

test("an owner with no organization in scope never sends the sample organization as a new group's tenant", async () => {
  const createGroup = vi.fn(async (_actor: string, payload: Partial<Group>) => ({ ...payload, id: "group-new", user_count: 0 }) as Group);
  renderAdmin({ createGroup }, ownerWithoutTenantData());
  selectTab("Groups");
  fireEvent.click(await screen.findByRole("button", { name: "Add Group" }));
  fireEvent.change(screen.getByLabelText("Group name"), { target: { value: "Trial Team" } });
  fireEvent.click(screen.getByRole("button", { name: "Create group" }));

  await waitFor(() => expect(createGroup).toHaveBeenCalled());
  expect(createGroup.mock.calls[0][1].tenant_id).toBeUndefined();
});

test("prompt phrase search filters exchanges and finds chats by matter number", async () => {
  const promptRecords = [
    {
      id: "message-jane-matter",
      user_id: "user-jane",
      user_name: "Jane Smith",
      user_email: "jane@example.test",
      thread_id: "thread-matter-1",
      thread_title: "Acme merger diligence",
      model_id: "model-synthetic",
      content: "Summarize the escrow terms.",
      created_at: "Jul 6, 2026, 5:00 PM UTC",
      created_at_iso: "2026-07-06T23:00:00Z",
      alert_count: 0,
    },
    {
      id: "message-casey-billing",
      user_id: "user-casey",
      user_name: "Casey Doe",
      user_email: "casey@example.test",
      thread_id: "thread-billing-1",
      thread_title: "Billing question",
      model_id: "model-synthetic",
      content: "Casey asks about billing.",
      created_at: "Jul 6, 2026, 6:00 PM UTC",
      created_at_iso: "2026-07-07T00:00:00Z",
      alert_count: 0,
    },
  ];
  const listPromptActivity = vi.fn(async () => promptRecords);
  const listRetentionThreads = vi.fn(async () => [
    {
      thread_id: "thread-matter-1",
      title: "Acme merger diligence",
      owner_user_id: "user-jane",
      matter_id: "matter-acme-001",
      matter_label: "Acme Corp — 12345.001 Merger",
      tags: [],
    },
  ]);

  renderAdmin({ listPromptActivity, listRetentionThreads });
  selectTab("Audit");
  expandPanel("User Prompt Activity");
  expect(await screen.findByText("Acme merger diligence")).toBeInTheDocument();

  const search = screen.getByRole("searchbox", { name: "Search prompt activity" });
  // Phrase search over prompt text.
  fireEvent.change(search, { target: { value: "billing" } });
  expect(screen.getByText("Billing question")).toBeInTheDocument();
  expect(screen.queryByText("Acme merger diligence")).not.toBeInTheDocument();
  // Client/matter number search rides the retention matter labels.
  fireEvent.change(search, { target: { value: "12345.001" } });
  expect(screen.getByText("Acme merger diligence")).toBeInTheDocument();
  expect(screen.queryByText("Billing question")).not.toBeInTheDocument();
  expect(screen.getByText("1 of 2 prompts")).toBeInTheDocument();
  // A miss says so instead of showing an empty void.
  fireEvent.change(search, { target: { value: "no-such-phrase" } });
  expect(screen.getByText("No prompts match this search.")).toBeInTheDocument();

  // Retention uses the same matter label, independently of prompt activity.
  expandPanel("User Prompt Activity");
  expandPanel("Data Retention");
  fireEvent.click(screen.getByRole("button", { name: "Tags and holds" }));
  expect(await screen.findByText("matter: Acme Corp — 12345.001 Merger", { selector: ".retention-tag-chip" })).toBeInTheDocument();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search chats and tags" }), {
    target: { value: "acme" },
  });
  expect(screen.getByText("Acme merger diligence")).toBeInTheDocument();
});

test("policy controls show no service note when nothing is limited", () => {
  const data = cloneData();
  data.platformSettings = {
    ...data.platformSettings!,
    tenant_admins_can_create_admins: true,
    require_sso_for_admins: false,
    default_user_group_enabled: true,
  };
  renderAdmin({}, data);
  selectTab("Policies");
  expandPanel("Policy Controls");
  expect(screen.queryByText(/Service policy:/)).not.toBeInTheDocument();
});
