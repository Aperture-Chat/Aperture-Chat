import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { BootstrapData, ChatThread, Role } from "../lib/types";
import { downloadChatTranscript } from "../lib/chatTranscript";
import { AppShell, type ViewKey } from "./AppShell";

vi.mock("../lib/chatTranscript", () => ({ downloadChatTranscript: vi.fn() }));

vi.mock("@remotion/player", async () => {
  const React = await import("react");

  return {
    Player: ({ inputProps }: { inputProps?: { video?: { title?: string } } }) =>
      React.createElement("div", { "data-testid": "remotion-player" }, inputProps?.video?.title ?? "Remotion player"),
  };
});


beforeEach(() => {
  window.localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  vi.mocked(globalThis.fetch).mockReset();
});

test("account drawer shows profile and personal usage without user management", () => {
  const data = cloneData();
  data.me = {
    ...data.me,
    phone: "970.397.8816",
    firm_name: "Example Corporation Founder",
    bio: "I like building useful things.",
  };
  const threads = [
    {
      id: "thread-usage",
      tenant_id: "tenant-example",
      owner_user_id: "user-admin",
      title: "Usage thread",
      model_id: "openrouter-openai-gpt-4o-mini",
      group_id: "group-litigation",
      pinned: false,
      used_agent: false,
      updated_at: "Just now",
      messages: [
        { id: "msg-1", role: "user", content: "Review the draft.", createdAt: "9:00 AM", status: "ok" },
        { id: "msg-2", role: "assistant", content: "Draft reviewed.", createdAt: "9:01 AM", status: "ok" },
      ],
    },
  ] satisfies ChatThread[];

  renderShell(data, vi.fn(), vi.fn(), threads);
  fireEvent.click(screen.getByText("Alex Morgan"));

  expect(screen.getByText("Role")).toBeInTheDocument();
  expect(screen.getByText("Organization")).toBeInTheDocument();
  expect(screen.getByText("Sign-in")).toBeInTheDocument();
  expect(screen.getByText("Usage this month")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Edit account profile for Alex Morgan/ })).toBeInTheDocument();
  const profile = screen.getByRole("region", { name: "Your profile" });
  expect(within(profile).getByText("alex.morgan@example.com")).toBeInTheDocument();
  expect(within(profile).getByText("Phone")).toBeInTheDocument();
  expect(within(profile).getByText("970.397.8816")).toBeInTheDocument();
  expect(within(profile).getByText("Firm")).toBeInTheDocument();
  expect(within(profile).getByText("Example Corporation Founder")).toBeInTheDocument();
  expect(within(profile).getByText("Bio")).toBeInTheDocument();
  expect(within(profile).getByText("I like building useful things.")).toBeInTheDocument();
  expect(screen.queryByText("Profile")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Current password")).not.toBeInTheDocument();
  expect(screen.queryByText("Admin user management")).not.toBeInTheDocument();
  expect(screen.queryByText("Connected to /api/admin/users.")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Create account" })).not.toBeInTheDocument();
  // Opening reads only the signed-in person's own account state.
  const calledUrls = vi
    .mocked(globalThis.fetch)
    .mock.calls.map(([input]) => String(input));
  expect(calledUrls).toEqual(
    calledUrls.filter((url) => /\/api\/(chat\/folders|auth\/(me\/usage-budget|me\/usage-summary|mfa\/status))$/.test(url)),
  );
});

test("account drawer edits the signed-in user's profile", async () => {
  const onProfileUpdate = vi.fn().mockResolvedValue(undefined);

  renderShell(
    cloneData(),
    vi.fn(),
    vi.fn(),
    [],
    null,
    vi.fn(),
    undefined,
    undefined,
    vi.fn(),
    vi.fn(),
    "chat",
    { onProfileUpdate },
  );
  fireEvent.click(screen.getByText("Alex Morgan"));
  fireEvent.click(screen.getByRole("button", { name: /Edit account profile/ }));

  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: "Taylor Example" },
  });
  fireEvent.change(screen.getByLabelText("Phone number"), {
    target: { value: "+1 555 0100" },
  });
  fireEvent.change(screen.getByLabelText("Firm or organization"), {
    target: { value: "Meridian Advisory LLP" },
  });
  fireEvent.change(screen.getByLabelText("Website"), {
    target: { value: "https://meridian.example.com" },
  });
  fireEvent.change(screen.getByLabelText("Profile photo URL"), {
    target: { value: "https://example.com/matthew.png" },
  });
  fireEvent.change(screen.getByLabelText("Bio"), {
    target: { value: "AI automation and legal workflow builder." },
  });
  const saveProfileButton = screen.getByRole("button", { name: /Save profile/ });
  fireEvent.click(saveProfileButton);

  await waitFor(() =>
    expect(onProfileUpdate).toHaveBeenCalledWith({
      display_name: "Taylor Example",
      firm_name: "Meridian Advisory LLP",
      website_url: "https://meridian.example.com",
      phone: "+1 555 0100",
      avatar_url: "https://example.com/matthew.png",
      bio: "AI automation and legal workflow builder.",
    }),
  );
  expect((await screen.findAllByText("Profile saved.")).length).toBeGreaterThan(0);
});

test("API-enabled users can create a one-time key from the account drawer", async () => {
  const data = cloneData();
  const jane = data.users.find((user) => user.id === "user-jane")!;
  data.me = jane;
  data.groups = data.groups.map((group) =>
    group.id === "group-litigation"
      ? { ...group, permissions: { ...group.permissions, api_access: true } }
      : group,
  );
  const onApiKeyLoad = vi.fn().mockResolvedValue({ enabled: true, has_key: false });
  const onApiKeyCreate = vi.fn().mockResolvedValue({
    enabled: true,
    has_key: true,
    masked_value: "apt_example••••••••1234",
    created_at: "2026-07-11T20:00:00Z",
    last_used_at: null,
    secret_value: "apt_example-personal-secret-1234",
  });

  renderShell(
    data,
    vi.fn(),
    vi.fn(),
    [],
    null,
    vi.fn(),
    "USER",
    undefined,
    vi.fn(),
    vi.fn(),
    "chat",
    { onApiKeyLoad, onApiKeyCreate },
  );
  fireEvent.click(screen.getByRole("button", { name: /Account:/ }));

  const apiDetails = screen.getByText("API access").closest("details");
  expect(apiDetails).not.toBeNull();
  expect(apiDetails).not.toHaveAttribute("open");
  fireEvent.click(screen.getByText("API access"));
  expect(apiDetails).toHaveAttribute("open");
  expect(await screen.findByDisplayValue(`${window.location.origin}/v1`)).toBeInTheDocument();
  expect(onApiKeyLoad).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Create key" }));

  expect(await screen.findByDisplayValue("apt_example-personal-secret-1234")).toBeInTheDocument();
  expect(screen.getByText(/shown only once/i)).toBeInTheDocument();
  expect(onApiKeyCreate).toHaveBeenCalledTimes(1);
});

test("account drawer omits API access while the admin permission is off", async () => {
  const onApiKeyLoad = vi.fn().mockResolvedValue({ enabled: false, has_key: false });

  renderShell(
    cloneData(),
    vi.fn(),
    vi.fn(),
    [],
    null,
    vi.fn(),
    "PLATFORM_OWNER",
    undefined,
    vi.fn(),
    vi.fn(),
    "chat",
    { onApiKeyLoad },
  );
  fireEvent.click(screen.getByRole("button", { name: /Account:/ }));

  await waitFor(() => expect(onApiKeyLoad).toHaveBeenCalledTimes(1));
  expect(screen.queryByText("API access")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Create key" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Platform API URL")).not.toBeInTheDocument();
});

test("platform owners see API access from the organization policy without a group grant", () => {
  const data = cloneData();
  data.me = {
    ...data.me,
    role: "PLATFORM_OWNER",
    group_ids: [],
  };
  data.platformSettings = {
    ...data.platformSettings!,
    downstream_api_enabled: true,
  };

  renderShell(data, vi.fn(), vi.fn(), [], null, vi.fn(), "PLATFORM_OWNER");
  fireEvent.click(screen.getByRole("button", { name: /Account:/ }));

  expect(screen.getByText("API access")).toBeInTheDocument();
  expect(screen.getByText("OpenAI-compatible access")).toBeInTheDocument();
});

test("account drawer rejects uploaded profile photos over five megabytes", () => {
  const onProfileUpdate = vi.fn().mockResolvedValue(undefined);

  renderShell(
    cloneData(),
    vi.fn(),
    vi.fn(),
    [],
    null,
    vi.fn(),
    undefined,
    undefined,
    vi.fn(),
    vi.fn(),
    "chat",
    { onProfileUpdate },
  );
  fireEvent.click(screen.getByText("Alex Morgan"));
  fireEvent.click(screen.getByRole("button", { name: /Edit account profile/ }));

  expect(screen.getByText("Image files up to 5 MB.")).toBeInTheDocument();
  const oversizedFile = new File([new Uint8Array((5 * 1024 * 1024) + 1)], "large-profile.png", {
    type: "image/png",
  });
  fireEvent.change(screen.getByLabelText("Upload photo"), {
    target: { files: [oversizedFile] },
  });

  expect(screen.getByText("Choose a profile photo that is 5 MB or smaller.")).toBeInTheDocument();
  expect(onProfileUpdate).not.toHaveBeenCalled();
});

test("local account drawer can submit a password update", async () => {
  const ownerData = cloneData();
  ownerData.me = ownerData.users.find((user) => user.id === "user-owner") ?? ownerData.me;
  const onPasswordUpdate = vi.fn().mockResolvedValue(undefined);

  renderShell(
    ownerData,
    vi.fn(),
    vi.fn(),
    [],
    null,
    vi.fn(),
    "PLATFORM_OWNER",
    undefined,
    vi.fn(),
    vi.fn(),
    "chat",
    { onPasswordUpdate },
  );
  fireEvent.click(screen.getByText("Aperture Platform Owner"));
  expect(screen.queryByLabelText("Current password")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Change password" }));
  fireEvent.change(screen.getByLabelText("Current password"), {
    target: { value: "old-password-123" },
  });
  fireEvent.change(screen.getByLabelText("New password"), {
    target: { value: "new-password-123" },
  });
  fireEvent.change(screen.getByLabelText("Confirm new password"), {
    target: { value: "new-password-123" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Update password/ }));

  await waitFor(() =>
    expect(onPasswordUpdate).toHaveBeenCalledWith({
      current_password: "old-password-123",
      new_password: "new-password-123",
    }),
  );
  expect((await screen.findAllByText("Password updated.")).length).toBeGreaterThan(0);
});

test("sidebar shows the full logo when expanded and the icon when collapsed", () => {
  const data = cloneData();
  data.currentTenant.icon_url = "/tenant-icon.svg";
  data.currentTenant.logo_url = "/tenant-logo.svg";

  renderShell(data);

  const logo = screen.getByLabelText("Aperture Chat");
  const mark = logo.querySelector<HTMLImageElement>("img.custom-logo-mark");
  expect(mark).toBeInTheDocument();
  expect(mark).toHaveAttribute("src", "/tenant-logo.svg");
  expect(logo).toHaveClass("has-logo-image");
  fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
  expect(screen.getByLabelText("Aperture Chat").querySelector("img")).toHaveAttribute("src", "/tenant-icon.svg");
});

test("the collapse control lives on the rail's edge and stays one control in both states", () => {
  renderShell(cloneData());

  const control = screen.getByRole("button", { name: "Collapse sidebar" });
  expect(control).toHaveAttribute("aria-expanded", "true");
  expect(control).toHaveAttribute("aria-controls", "workspace-navigation");
  // Anything in the logo row would push the navigation when the rail narrows.
  expect(control.closest(".sidebar")).toBeNull();

  fireEvent.click(control);
  expect(screen.getByRole("button", { name: "Expand sidebar" })).toBe(control);
  expect(control).toHaveAttribute("aria-expanded", "false");

  fireEvent.click(control);
  expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBe(control);
  expect(control).toHaveAttribute("aria-expanded", "true");
});

test("an open overlay takes the collapse control out of reach along with the rail", () => {
  renderShell(cloneData());

  const control = screen.getByRole("button", { name: "Collapse sidebar" });
  expect(control).not.toHaveAttribute("inert");

  fireEvent.click(screen.getByRole("button", { name: "Help" }));
  expect(control).toHaveAttribute("inert");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(control).not.toHaveAttribute("inert");

  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(control).toHaveAttribute("inert");
});

test("both brand layers stay mounted to crossfade, and only the visible one names the brand", () => {
  const data = cloneData();
  data.currentTenant.icon_url = "/tenant-icon.svg";
  data.currentTenant.logo_url = "/tenant-logo.svg";
  const { container } = renderShell(data);

  const expectBothLayers = () => {
    expect(container.querySelector('.sidebar img[src="/tenant-logo.svg"]')).toBeInTheDocument();
    expect(container.querySelector('.sidebar img[src="/tenant-icon.svg"]')).toBeInTheDocument();
  };

  expectBothLayers();
  expect(screen.getByLabelText("Aperture Chat")).not.toHaveClass("logo-compact");
  expect(container.querySelector(".logo-compact")).toHaveAttribute("aria-hidden", "true");

  fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));

  expectBothLayers();
  expect(screen.getByLabelText("Aperture Chat")).toHaveClass("logo-compact");
  expect(container.querySelector(".logo:not(.logo-compact)")).toHaveAttribute("aria-hidden", "true");
});

test("the chat list stays put behind the closing rail, out of reach, and keeps its open width", () => {
  const { container } = renderShell(cloneData(), vi.fn(), vi.fn(), [shellThread("thread-kept", "Kept chat")]);
  const app = container.querySelector(".app") as HTMLElement;
  const row = screen.getByText("Kept chat");
  const library = row.closest(".sidebar-main");
  expect(library).not.toHaveAttribute("inert");
  expect(app.style.getPropertyValue("--rail-open-width")).toBe("226px");

  fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));

  expect(screen.getByText("Kept chat")).toBe(row);
  expect(library).toHaveAttribute("inert");
  expect(app.style.getPropertyValue("--app-content-left")).toBe("76px");
  expect(app.style.getPropertyValue("--rail-open-width")).toBe("226px");

  fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
  expect(library).not.toHaveAttribute("inert");
});

test("closing a drawer returns focus to what opened it", () => {
  renderShell(cloneData());

  const account = screen.getByRole("button", { name: /Account:/ });
  account.focus();
  fireEvent.click(account);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Account" })).not.toBeInTheDocument();
  expect(account).toHaveFocus();

  const help = screen.getByRole("button", { name: "Help" });
  help.focus();
  fireEvent.click(help);
  fireEvent.click(within(screen.getByRole("dialog", { name: "Help" })).getByRole("button", { name: "Close" }));
  expect(help).toHaveFocus();
});

test("a phone drawer opened from the hidden sidebar returns focus to the menu button", () => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  renderShell(cloneData());

  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  const account = screen.getByRole("button", { name: /Account:/ });
  account.focus();
  fireEvent.click(account);
  fireEvent.keyDown(document, { key: "Escape" });

  expect(screen.getByRole("button", { name: "Open menu" })).toHaveFocus();
});

test("account drawer sign out action calls the provided callback", () => {
  const onSignOut = vi.fn();

  renderShell(cloneData(), vi.fn(), vi.fn(), [], null, vi.fn(), undefined, onSignOut);
  fireEvent.click(screen.getByText("Alex Morgan"));
  fireEvent.click(screen.getByRole("button", { name: /Sign out/ }));

  expect(onSignOut).toHaveBeenCalledTimes(1);
});

test("admins can preview the regular user workspace from account settings", () => {
  const data = cloneData();
  const onViewAsRoleChange = vi.fn();

  renderShell(data, vi.fn(), vi.fn(), [], null, onViewAsRoleChange);
  fireEvent.click(screen.getByText("Alex Morgan"));

  const previewGroup = screen.getByRole("radiogroup", { name: "Preview role" });
  expect(within(previewGroup).getByRole("radio", { name: "Admin" })).toHaveAttribute("aria-checked", "true");
  expect(within(previewGroup).getByRole("radio", { name: "User" })).toBeInTheDocument();
  expect(within(previewGroup).queryByRole("radio", { name: "Owner" })).not.toBeInTheDocument();

  fireEvent.click(within(previewGroup).getByRole("radio", { name: "User" }));
  expect(onViewAsRoleChange).toHaveBeenCalledWith("USER");
});

test("user preview hides admin console entry points while keeping a way back to admin", () => {
  const data = cloneData();
  data.me = { ...data.me, role: "USER" };
  const onViewAsRoleChange = vi.fn();

  renderShell(data, vi.fn(), vi.fn(), [], "USER", onViewAsRoleChange, "TENANT_ADMIN");

  const primaryNav = screen.getByRole("navigation", { name: "Primary" });
  expect(within(primaryNav).queryByRole("button", { name: "Admin" })).not.toBeInTheDocument();
  expect(within(primaryNav).queryByRole("button", { name: "Platform" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByText("Alex Morgan"));
  const previewGroup = screen.getByRole("radiogroup", { name: "Preview role" });
  expect(within(previewGroup).getByRole("radio", { name: "User" })).toHaveAttribute("aria-checked", "true");
  fireEvent.click(within(previewGroup).getByRole("radio", { name: "Admin" }));
  expect(onViewAsRoleChange).toHaveBeenCalledWith(null);
});

test("platform owners can preview admin and user workspaces", () => {
  const ownerData = cloneData();
  ownerData.me = ownerData.users.find((user) => user.id === "user-owner") ?? ownerData.me;
  const onViewAsRoleChange = vi.fn();

  renderShell(ownerData, vi.fn(), vi.fn(), [], null, onViewAsRoleChange, "PLATFORM_OWNER");
  fireEvent.click(screen.getByText("Aperture Platform Owner"));

  const previewGroup = screen.getByRole("radiogroup", { name: "Preview role" });
  expect(within(previewGroup).getByRole("radio", { name: "Owner" })).toHaveAttribute("aria-checked", "true");
  expect(within(previewGroup).getByRole("radio", { name: "Admin" })).toBeInTheDocument();
  expect(within(previewGroup).getByRole("radio", { name: "User" })).toBeInTheDocument();

  fireEvent.click(within(previewGroup).getByRole("radio", { name: "Admin" }));
  expect(onViewAsRoleChange).toHaveBeenCalledWith("TENANT_ADMIN");
});

test("regular users do not see admin or platform entry points", () => {
  const data = cloneData();
  data.me = data.users.find((user) => user.id === "user-jane") ?? data.me;

  renderShell(data);

  const primaryNav = screen.getByRole("navigation", { name: "Primary" });
  expect(within(primaryNav).queryByRole("button", { name: "Admin" })).not.toBeInTheDocument();
  expect(within(primaryNav).queryByRole("button", { name: "Platform" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Preferences" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Account:/ }));
  const accountDrawer = screen.getByRole("dialog", { name: "Account" });
  expect(within(accountDrawer).queryByRole("button", { name: /console/ })).not.toBeInTheDocument();
});

test("admins reach their console from the account drawer, outside the primary navigation", () => {
  const adminData = cloneData();
  const adminViewChange = vi.fn();
  renderShell(adminData, adminViewChange);

  const primaryNav = screen.getByRole("navigation", { name: "Primary" });
  expect(within(primaryNav).queryByRole("button", { name: "Admin" })).not.toBeInTheDocument();
  expect(within(primaryNav).queryByRole("button", { name: "Platform" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Alex Morgan"));
  const accountDrawer = screen.getByRole("dialog", { name: "Account" });
  expect(within(accountDrawer).getByRole("button", { name: /Admin console/ })).toBeInTheDocument();
  expect(within(accountDrawer).queryByRole("button", { name: /Platform owner console/ })).not.toBeInTheDocument();
  fireEvent.click(within(accountDrawer).getByRole("button", { name: /Admin console/ }));
  expect(adminViewChange).toHaveBeenCalledWith("admin");
});

test("platform owners reach both management consoles from the account drawer", () => {
  const ownerData = cloneData();
  ownerData.me = ownerData.users.find((user) => user.id === "user-owner") ?? ownerData.me;
  const ownerViewChange = vi.fn();
  renderShell(ownerData, ownerViewChange);

  const primaryNav = screen.getByRole("navigation", { name: "Primary" });
  expect(within(primaryNav).queryByRole("button", { name: "Admin" })).not.toBeInTheDocument();
  expect(within(primaryNav).queryByRole("button", { name: "Platform" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Aperture Platform Owner"));
  const accountDrawer = screen.getByRole("dialog", { name: "Account" });
  expect(within(accountDrawer).getByRole("button", { name: /Admin console/ })).toBeInTheDocument();
  fireEvent.click(within(accountDrawer).getByRole("button", { name: /Platform owner console/ }));
  expect(ownerViewChange).toHaveBeenCalledWith("platform");
});

test("primary navigation leads with New chat and Search, and chat history is always visible", () => {
  const onNewChat = vi.fn();
  const onViewChange = vi.fn();
  renderShell(cloneData(), onViewChange, onNewChat, [
    shellThread("thread-visible", "Quarterly planning"),
  ]);

  const primaryNav = screen.getByRole("navigation", { name: "Primary" });
  const destinations = Array.from(primaryNav.querySelectorAll("button, a")).map((element) =>
    element.getAttribute("aria-label"),
  );
  expect(destinations).toEqual(["New chat", "Search", "Drafts", "Review", "Agents", "Library"]);

  fireEvent.click(within(primaryNav).getByRole("button", { name: "New chat" }));
  expect(onNewChat).toHaveBeenCalledTimes(1);
  expect(onViewChange).not.toHaveBeenCalledWith("chat");

  fireEvent.click(within(primaryNav).getByRole("button", { name: "Search" }));
  expect(screen.getByRole("dialog", { name: /Search/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Close search dialog" }));

  // Chats start open with no nested disclosures between the user and a chat.
  expect(screen.getByRole("button", { name: "Chats" })).toHaveAttribute("aria-expanded", "true");
  expect(screen.queryByRole("button", { name: "Recent" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Quarterly planning" })).toBeInTheDocument();
  // Empty folder and pinned groups stay hidden instead of rendering placeholders.
  expect(screen.queryByRole("group", { name: "Folders" })).not.toBeInTheDocument();
  expect(screen.queryByRole("group", { name: "Pinned" })).not.toBeInTheDocument();
  expect(screen.queryByText("No folders yet.")).not.toBeInTheDocument();
});

test("an empty chat history says where conversations will appear", () => {
  renderShell(cloneData());

  expect(screen.getByText("Your conversations will appear here.")).toBeInTheDocument();
});

test("chat row actions live in one menu that closes on Escape and returns focus", () => {
  const onArchiveThread = vi.fn();
  renderShell(cloneData(), vi.fn(), vi.fn(), [shellThread("thread-menu", "Vendor summary")], null, vi.fn(), undefined, undefined, onArchiveThread);

  const sidebar = document.querySelector(".sidebar") as HTMLElement;
  expect(within(sidebar).queryByRole("button", { name: "Pin chat" })).not.toBeInTheDocument();
  const trigger = within(sidebar).getByRole("button", { name: "More actions for Vendor summary" });
  expect(trigger).toHaveAttribute("aria-haspopup", "menu");

  fireEvent.click(trigger);
  const menu = screen.getByRole("menu", { name: "Actions for Vendor summary" });
  // The menu lives at the top layer, outside every sidebar section that could
  // clip it, and is fixed to its trigger's position.
  expect(menu.parentElement).toBe(document.body);
  expect(sidebar.contains(menu)).toBe(false);
  expect(menu.style.top).not.toBe("");
  expect(menu.style.left).not.toBe("");
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Pin chat",
    "Move to folder",
    "Download",
    "Archive",
    "Delete",
  ]);
  expect(within(menu).getByRole("menuitem", { name: "Pin chat" })).toHaveFocus();
  fireEvent.keyDown(menu, { key: "ArrowUp" });
  expect(within(menu).getByRole("menuitem", { name: "Delete" })).toHaveFocus();

  fireEvent.keyDown(menu, { key: "Escape" });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();

  fireEvent.click(trigger);
  fireEvent.pointerDown(document.querySelector(".main-surface") as HTMLElement);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();

  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
  expect(onArchiveThread).toHaveBeenCalledWith("thread-menu");
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

test("a chat is deleted from its own menu only after saying so, and focus moves to the next chat", async () => {
  let agree: () => void = () => undefined;
  const onDeleteThread = vi.fn(() => new Promise<void>((resolve) => { agree = resolve; }));
  const chats = [shellThread("thread-a", "Vendor summary"), shellThread("thread-b", "Renewal memo")];
  renderShell(cloneData(), vi.fn(), vi.fn(), chats, null, vi.fn(), undefined, undefined, vi.fn(), vi.fn(), "chat", { onDeleteThread });

  fireEvent.click(screen.getByRole("button", { name: "More actions for Vendor summary" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
  const question = screen.getByRole("menu", { name: "Delete Vendor summary?" });
  expect(question).toHaveTextContent("It cannot be brought back.");
  expect(within(question).getByRole("menuitem", { name: "Keep this chat" })).toHaveFocus();
  fireEvent.click(within(question).getByRole("menuitem", { name: "Keep this chat" }));
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(onDeleteThread).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "More actions for Vendor summary" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete chat" }));
  expect(onDeleteThread).toHaveBeenCalledWith("thread-a");
  expect(screen.getByRole("menuitem", { name: "Deleting…" })).toBeDisabled();
  await act(async () => agree());
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Renewal memo" })).toHaveFocus();
});

test("a chat that may not be deleted says why and stays", async () => {
  const onDeleteThread = vi.fn(async () => { throw new Error("This chat is on hold and cannot be deleted."); });
  renderShell(
    cloneData(), vi.fn(), vi.fn(), [shellThread("thread-a", "Vendor summary")], null, vi.fn(), undefined, undefined, vi.fn(), vi.fn(), "chat",
    { onDeleteThread },
  );
  fireEvent.click(screen.getByRole("button", { name: "More actions for Vendor summary" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete chat" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("This chat is on hold and cannot be deleted.");
  expect(screen.getByRole("menu", { name: "Delete Vendor summary?" })).toBeInTheDocument();
});

test("a chat is downloaded as Word or text, and says what was left out", async () => {
  const download = vi.mocked(downloadChatTranscript);
  download.mockResolvedValueOnce([]).mockResolvedValueOnce(["1 picture could not be read."]).mockRejectedValueOnce(new Error("x"));
  renderShell(cloneData(), vi.fn(), vi.fn(), [shellThread("thread-a", "Vendor summary")]);
  const open = () => {
    fireEvent.click(screen.getByRole("button", { name: "More actions for Vendor summary" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Download" }));
    return screen.getByRole("menu", { name: "Download Vendor summary" });
  };

  expect(within(open()).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Word document", "Text file (Markdown)"]);
  expect(screen.getByRole("menuitem", { name: "Word document" })).toHaveFocus();
  fireEvent.click(screen.getByRole("menuitem", { name: "Word document" }));
  await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  expect(download).toHaveBeenCalledWith(
    expect.objectContaining({ id: "thread-a" }), "docx", { userId: "user-admin", person: "Alex Morgan", assistant: expect.any(String) },
  );

  open();
  fireEvent.click(screen.getByRole("menuitem", { name: "Text file (Markdown)" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("1 picture could not be read.");
  fireEvent.click(screen.getByRole("menuitem", { name: "Word document" }));
  expect(await screen.findByText("The file could not be made. Please try again.")).toBeInTheDocument();
});

test("Move to folder lists folders in the same floating menu", () => {
  window.localStorage.setItem(
    "aperture-chat-folders-user-admin",
    JSON.stringify([
      { id: "folder-clients", name: "Clients", created_at: "2026-06-29T00:00:00.000Z" },
      { id: "folder-renewals", name: "Renewals", created_at: "2026-06-29T00:00:00.000Z", parent_id: "folder-clients" },
    ]),
  );
  const onMoveThreadToFolder = vi.fn();
  renderShell(cloneData(), vi.fn(), vi.fn(), [shellThread("thread-file", "Renewal memo")], null, vi.fn(), undefined, undefined, vi.fn(), onMoveThreadToFolder);

  fireEvent.click(screen.getByRole("button", { name: "More actions for Renewal memo" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Move to folder" }));
  const folderMenu = screen.getByRole("menu", { name: "Move Renewal memo to a folder" });
  expect(folderMenu.parentElement).toBe(document.body);
  expect(within(folderMenu).getByRole("menuitem", { name: "Clients" })).toHaveFocus();
  expect(within(folderMenu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Clients",
    "Renewals",
    "New folder",
  ]);

  fireEvent.click(within(folderMenu).getByRole("menuitem", { name: "Renewals" }));
  expect(onMoveThreadToFolder).toHaveBeenCalledWith("thread-file", "folder-renewals");
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

test("management consoles open only from the account panel, for the roles that can use them", () => {
  const railConsoleLinks = () =>
    within(document.querySelector(".sidebar") as HTMLElement).queryAllByRole("link", { name: /console/i });
  const openAccount = () => {
    fireEvent.click(screen.getByRole("button", { name: /^Account:/ }));
    return screen.getByRole("dialog", { name: "Account" });
  };

  const ownerViewChange = vi.fn();
  const owner = cloneData();
  owner.me = { ...owner.me, role: "PLATFORM_OWNER" };
  const ownerRender = renderShell(owner, ownerViewChange);
  expect(railConsoleLinks()).toEqual([]);
  const ownerAccount = openAccount();
  expect(within(ownerAccount).getByRole("button", { name: /Admin console/ })).toBeInTheDocument();
  fireEvent.click(within(ownerAccount).getByRole("button", { name: /Platform owner console/ }));
  expect(ownerViewChange).toHaveBeenCalledWith("platform");
  ownerRender.unmount();

  const admin = cloneData();
  admin.me = { ...admin.me, role: "TENANT_ADMIN" };
  const adminRender = renderShell(admin);
  expect(railConsoleLinks()).toEqual([]);
  const adminAccount = openAccount();
  expect(within(adminAccount).getByRole("button", { name: /Admin console/ })).toBeInTheDocument();
  expect(within(adminAccount).queryByRole("button", { name: /Platform owner console/ })).not.toBeInTheDocument();
  adminRender.unmount();

  const user = cloneData();
  user.me = { ...user.me, role: "USER" };
  renderShell(user);
  expect(railConsoleLinks()).toEqual([]);
  const userAccount = openAccount();
  expect(within(userAccount).queryByRole("button", { name: /Admin console/ })).not.toBeInTheDocument();
  expect(within(userAccount).queryByRole("button", { name: /Platform owner console/ })).not.toBeInTheDocument();
});

test("the account card tells admins how many model access requests are waiting", () => {
  const accountButton = () => screen.getByRole("button", { name: /^Account:/ });
  const withWaiting = (role: Role, count: number | null) => {
    const data = cloneData();
    data.me = { ...data.me, role };
    data.modelAccessRequestCount = count;
    return renderShell(data);
  };

  const several = withWaiting("TENANT_ADMIN", 3);
  expect(accountButton()).toHaveAccessibleName(expect.stringMatching(/, 3 pending model access requests$/));
  expect(accountButton()).toHaveTextContent("3");
  expect(accountButton()).toHaveAttribute("data-tooltip", expect.stringContaining("3 pending model access requests"));
  several.unmount();

  const one = withWaiting("PLATFORM_OWNER", 1);
  expect(accountButton()).toHaveAccessibleName(expect.stringMatching(/, 1 pending model access request$/));
  expect(accountButton()).toHaveTextContent("1");
  expect(accountButton()).toHaveAttribute("data-tooltip", expect.stringContaining("1 pending model access request."));
  one.unmount();

  const none = withWaiting("TENANT_ADMIN", 0);
  expect(accountButton()).not.toHaveAccessibleName(expect.stringMatching(/pending/));
  expect(accountButton().querySelector(".account-card-count")).toBeNull();
  expect(accountButton()).toHaveAttribute("data-tooltip", "Open your account to edit your profile, password, and usage");
  none.unmount();

  const unknown = withWaiting("TENANT_ADMIN", null);
  expect(accountButton().querySelector(".account-card-count")).toBeNull();
  unknown.unmount();

  // A person who cannot open the Admin console, or an admin previewing one,
  // has nothing to act on.
  withWaiting("USER", 2);
  expect(accountButton()).not.toHaveAccessibleName(expect.stringMatching(/pending/));
  expect(accountButton().querySelector(".account-card-count")).toBeNull();
});

test("a screen capture lifts the report panel and the dimming behind it off the page", () => {
  const sheet = document.createElement("style");
  // Vitest empties `.css?raw` imports, so the real rules come from disk.
  sheet.textContent = readFileSync(resolve(process.cwd(), "src/support-tickets.css"), "utf8");
  document.head.append(sheet);
  try {
    renderShell(cloneData());
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    fireEvent.click(screen.getByRole("button", { name: /^Report a problem\s*Report an issue/ }));
    const panel = screen.getByRole("dialog", { name: "Report a problem" });
    const dimming = document.querySelector(".utility-backdrop");
    expect(panel).not.toHaveStyle({ visibility: "hidden" });
    expect(dimming).not.toHaveStyle({ visibility: "hidden" });

    document.documentElement.classList.add("is-capturing-report");
    expect(panel).toHaveStyle({ visibility: "hidden" });
    expect(dimming).toHaveStyle({ visibility: "hidden" });
  } finally {
    document.documentElement.classList.remove("is-capturing-report");
    sheet.remove();
  }
});

test("draft mode hides the disabled sidebar expand control", () => {
  renderShell(
    cloneData(),
    vi.fn(),
    vi.fn(),
    [],
    null,
    vi.fn(),
    "TENANT_ADMIN",
    undefined,
    vi.fn(),
    vi.fn(),
    "drafts",
  );

  expect(screen.queryByRole("button", { name: "Expand sidebar" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Collapse sidebar" })).not.toBeInTheDocument();
});

test("mobile navigation uses only the menu control and hides desktop collapse", () => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 462 });
  const { container } = renderShell(cloneData());

  const menuButton = screen.getByRole("button", { name: "Open menu" });
  expect(screen.queryByRole("button", { name: "Collapse sidebar" })).not.toBeInTheDocument();
  expect((container.querySelector(".app") as HTMLElement).style.getPropertyValue("--app-content-left")).toBe("0px");

  fireEvent.click(menuButton);

  expect(screen.getAllByRole("button", { name: "Close menu" }).length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Collapse sidebar" })).not.toBeInTheDocument();
});

test("desktop shell exposes the visible sidebar boundary for fixed notices", () => {
  const { container } = renderShell(cloneData());

  expect((container.querySelector(".app") as HTMLElement).style.getPropertyValue("--app-content-left")).toBe("226px");
});

test("sidebar chats can be archived and moved into a folder", () => {
  const onArchiveThread = vi.fn();
  const onMoveThreadToFolder = vi.fn();
  const thread = {
    id: "thread-contract",
    tenant_id: "tenant-example",
    owner_user_id: "user-admin",
    title: "Contract review",
    model_id: "openrouter-openai-gpt-4o-mini",
    group_id: "group-litigation",
    pinned: false,
    used_agent: false,
    updated_at: "Just now",
    messages: [{ id: "msg-1", role: "user", content: "Review this.", createdAt: "9:00 AM", status: "ok" }],
  } satisfies ChatThread;

  renderShell(
    cloneData(),
    vi.fn(),
    vi.fn(),
    [thread],
    null,
    vi.fn(),
    "TENANT_ADMIN",
    undefined,
    onArchiveThread,
    onMoveThreadToFolder,
  );

  fireEvent.click(screen.getByRole("button", { name: "Create chat folder" }));
  fireEvent.change(screen.getByLabelText("Folder name"), { target: { value: "Matter folders" } });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));

  fireEvent.click(screen.getByRole("button", { name: "More actions for Contract review" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Move to folder" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Matter folders" }));
  expect(onMoveThreadToFolder).toHaveBeenCalledWith("thread-contract", expect.stringMatching(/^folder-/));

  fireEvent.click(screen.getByRole("button", { name: "More actions for Contract review" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
  expect(onArchiveThread).toHaveBeenCalledWith("thread-contract");
});

test("sidebar folders can be deleted and their chats move back to recent", () => {
  const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
  const folder = {
    id: "folder-client",
    name: "Client folder",
    created_at: "2026-06-29T00:00:00.000Z",
  };
  window.localStorage.setItem("aperture-chat-folders-user-admin", JSON.stringify([folder]));
  const onMoveThreadToFolder = vi.fn();
  const thread = shellThread("thread-client", "Client matter", {
    folder_id: "folder-client",
  });

  renderShell(
    cloneData(),
    vi.fn(),
    vi.fn(),
    [thread],
    null,
    vi.fn(),
    "TENANT_ADMIN",
    undefined,
    vi.fn(),
    onMoveThreadToFolder,
  );


  expect(screen.getByText("Client folder")).toBeInTheDocument();
  chooseInFolderMenu("Client folder", "Delete folder");

  expect(confirmSpy).toHaveBeenCalledWith(
    'Delete "Client folder"? Chats in this folder will stay in Recent.',
  );
  expect(onMoveThreadToFolder).toHaveBeenCalledWith("thread-client", null);
  expect(screen.queryByText("Client folder")).not.toBeInTheDocument();
  expect(screen.getByText("Client matter")).toBeInTheDocument();
});

test("sidebar caps folders, pinned chats, and recent chats behind view-all drawers", () => {
  const folders = Array.from({ length: 5 }, (_, index) => ({
    id: `folder-${index + 1}`,
    name: `Matter folder ${index + 1}`,
    created_at: "2026-06-29T00:00:00.000Z",
  }));
  window.localStorage.setItem("aperture-chat-folders-user-admin", JSON.stringify(folders));
  const pinnedThreads = Array.from({ length: 4 }, (_, index) =>
    shellThread(`pinned-${index + 1}`, `Pinned matter ${index + 1}`, { pinned: true }),
  );
  const recentThreads = Array.from({ length: 5 }, (_, index) =>
    shellThread(`recent-${index + 1}`, `Recent matter ${index + 1}`),
  );

  renderShell(cloneData(), vi.fn(), vi.fn(), [...pinnedThreads, ...recentThreads]);

  const sidebar = document.querySelector(".sidebar") as HTMLElement;
  expect(within(sidebar).getByText("Matter folder 1")).toBeInTheDocument();
  expect(within(sidebar).getByText("Matter folder 3")).toBeInTheDocument();
  expect(within(sidebar).queryByText("Matter folder 4")).not.toBeInTheDocument();
  expect(within(sidebar).getByRole("button", { name: "View all folders" })).toBeInTheDocument();

  expect(within(sidebar).getByText("Pinned matter 1")).toBeInTheDocument();
  expect(within(sidebar).getByText("Pinned matter 3")).toBeInTheDocument();
  expect(within(sidebar).queryByText("Pinned matter 4")).not.toBeInTheDocument();
  expect(within(sidebar).getByRole("button", { name: "View all pinned" })).toBeInTheDocument();

  expect(within(sidebar).getByText("Recent matter 1")).toBeInTheDocument();
  expect(within(sidebar).getByText("Recent matter 4")).toBeInTheDocument();
  expect(within(sidebar).queryByText("Recent matter 5")).not.toBeInTheDocument();
  expect(within(sidebar).getByRole("button", { name: "View all chats" })).toBeInTheDocument();

  fireEvent.click(within(sidebar).getByRole("button", { name: "View all folders" }));
  expect(screen.getByRole("dialog", { name: "All folders" })).toBeInTheDocument();
  expect(screen.getByText("Matter folder 5")).toBeInTheDocument();
});

test("a folder's menu starts a chat in it, and closes the way the chat menu does", () => {
  window.localStorage.setItem("aperture-chat-folders-user-admin", JSON.stringify([
    { id: "folder-1", name: "Clients", created_at: "2026-06-29T00:00:00.000Z" },
  ]));
  const onNewChat = vi.fn();
  renderShell(cloneData(), vi.fn(), onNewChat);
  const trigger = openFolderMenu("Clients");
  expect(screen.getByRole("menu", { name: "Actions for the folder Clients" })).toBeInTheDocument();
  const items = screen.getAllByRole("menuitem");
  expect(items[0]).toHaveFocus();
  fireEvent.keyDown(items[0], { key: "ArrowUp" });
  expect(items.at(-1)).toHaveFocus();
  fireEvent.keyDown(items.at(-1)!, { key: "ArrowDown" });
  expect(items[0]).toHaveFocus();
  fireEvent.keyDown(items[0], { key: "Escape" });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  openFolderMenu("Clients");
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({ top: 200, bottom: 228, right: 300 } as DOMRect);
  fireEvent.scroll(window);
  expect(screen.getByRole("menu")).toHaveStyle({ top: "232px", left: "80px" });
  fireEvent.pointerDown(screen.getAllByRole("menuitem")[0]);
  expect(screen.getByRole("menu")).toBeInTheDocument();
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  openFolderMenu("Clients");
  act(() => screen.getByRole("button", { name: "New chat" }).focus());
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  openFolderMenu("Clients");
  fireEvent.click(trigger);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  chooseInFolderMenu("Clients", "New chat in this folder");
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(onNewChat).toHaveBeenCalledExactlyOnceWith("folder-1");
});

test("every folder's settings and a new chat in it can be reached from the list of all folders", async () => {
  window.localStorage.setItem("aperture-chat-folders-user-admin", JSON.stringify(
    [1, 2, 3, 4].map((number) => ({ id: `folder-${number}`, name: `Matter ${number}`, created_at: `2026-06-2${number}T00:00:00.000Z` })),
  ));
  const onNewChat = vi.fn();
  renderShell(cloneData(), vi.fn(), onNewChat);
  const openList = () => fireEvent.click(screen.getByRole("button", { name: "View all folders" }));
  openList();
  fireEvent.click(screen.getByRole("button", { name: "Folder settings of Matter 4" }));
  expect(screen.queryByRole("dialog", { name: "All folders" })).not.toBeInTheDocument();
  expect(await screen.findByRole("dialog", { name: "Settings of Matter 4" })).toBeInTheDocument();
  expect(document.getElementById("workspace-content")).toHaveAttribute("inert");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  openList();
  fireEvent.click(screen.getByRole("button", { name: "New chat in the folder Matter 4" }));
  expect(onNewChat).toHaveBeenCalledExactlyOnceWith("folder-4");
  expect(screen.queryByRole("dialog", { name: "All folders" })).not.toBeInTheDocument();
});

test("folders nest as subfolders and a subtree delete returns chats to recent", () => {
  const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
  const onMoveThreadToFolder = vi.fn();
  const thread = shellThread("thread-acme", "Acme kickoff", {
    folder_id: "folder-grand",
    messages: [
      { id: "acme-prompt", role: "user", content: "Prepare the kickoff.", createdAt: "9:00 AM", status: "ok" },
      { id: "acme-reply", role: "assistant", content: "Folder preview answer.", createdAt: "9:01 AM", status: "ok" },
    ],
  });

  // A seeded three-level tree exercises the stored parent_id load path.
  window.localStorage.setItem(
    "aperture-chat-folders-user-admin",
    JSON.stringify([
      { id: "folder-root", name: "Clients", created_at: "2026-06-29T00:00:00.000Z" },
      { id: "folder-child", name: "Acme", created_at: "2026-06-29T00:00:00.000Z", parent_id: "folder-root" },
      { id: "folder-grand", name: "2026 Matters", created_at: "2026-06-29T00:00:00.000Z", parent_id: "folder-child" },
    ]),
  );

  renderShell(
    cloneData(),
    vi.fn(),
    vi.fn(),
    [thread],
    null,
    vi.fn(),
    "TENANT_ADMIN",
    undefined,
    vi.fn(),
    onMoveThreadToFolder,
  );


  // Subfolders stay hidden until their parent expands; the root badge counts
  // every chat in the subtree, not only direct children.
  expect(screen.getByRole("button", { name: "Clients 1" })).toBeInTheDocument();
  expect(screen.queryByText("Acme")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Clients 1" }));
  fireEvent.click(screen.getByRole("button", { name: "Acme 1" }));
  fireEvent.click(screen.getByRole("button", { name: "2026 Matters 1" }));
  const folderChat = screen.getByRole("button", { name: "Acme kickoff" });
  fireEvent.focus(folderChat);
  expect(within(document.querySelector(".chat-hover-preview") as HTMLElement).getByText("Folder preview answer.")).toBeInTheDocument();
  fireEvent.keyDown(window, { key: "Escape" });

  // New subfolders can be created at any level up to the depth cap.
  chooseInFolderMenu("Clients", "Create subfolder");
  fireEvent.change(screen.getByLabelText("Folder name"), { target: { value: "Beta Corp" } });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  expect(screen.getByRole("button", { name: "Beta Corp 0" })).toBeInTheDocument();

  chooseInFolderMenu("2026 Matters", "Create subfolder");
  fireEvent.change(screen.getByLabelText("Folder name"), { target: { value: "Archive" } });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  expect(screen.getByRole("button", { name: "Archive 0" })).toBeInTheDocument();
  // The fourth level is the cap: no deeper subfolder control renders.
  openFolderMenu("Archive");
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "New chat in this folder", "Folder settings", "Delete folder",
  ]);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });

  const stored = JSON.parse(
    window.localStorage.getItem("aperture-chat-folders-user-admin") ?? "[]",
  ).folders as Array<{ name: string; parent_id?: string | null }>;
  expect(stored.find((folder) => folder.name === "Beta Corp")?.parent_id).toBe("folder-root");
  expect(stored.find((folder) => folder.name === "Archive")?.parent_id).toBe("folder-grand");

  // Deleting the root removes the whole subtree and frees its chats.
  chooseInFolderMenu("Clients", "Delete folder");
  expect(confirmSpy).toHaveBeenCalledWith(
    'Delete "Clients" and its 4 subfolders? Chats in them will stay in Recent.',
  );
  expect(onMoveThreadToFolder).toHaveBeenCalledWith("thread-acme", null);
  expect(screen.queryByText("Clients")).not.toBeInTheDocument();
  expect(
    JSON.parse(window.localStorage.getItem("aperture-chat-folders-user-admin") ?? "{}").folders,
  ).toEqual([]);
});

test("a folder another browser already gave the account takes this browser's chats", async () => {
  window.localStorage.setItem("aperture-chat-folders-user-admin", JSON.stringify([
    { id: "folder-here", name: "Clients", created_at: "2026-06-29T00:00:00.000Z" },
  ]));
  vi.mocked(globalThis.fetch).mockImplementation(async () => new Response(
    JSON.stringify([{ id: "folder-account", name: "Clients", created_at: "2026-06-28T00:00:00.000Z", parent_id: null }]),
    { status: 200, headers: { "Content-Type": "application/json" } },
  ));
  const onMoveThreadToFolder = vi.fn();
  renderShell(cloneData(), vi.fn(), vi.fn(), [
    shellThread("thread-filed", "Lease", { folder_id: "folder-here", archived: true }),
    shellThread("thread-loose", "Budget"),
  ], null, vi.fn(), undefined, undefined, vi.fn(), onMoveThreadToFolder);
  await waitFor(() => expect(onMoveThreadToFolder).toHaveBeenCalledWith("thread-filed", "folder-account", { keepArchived: true }));
  expect(onMoveThreadToFolder.mock.calls.every(([id]) => id === "thread-filed")).toBe(true);
  expect(screen.getAllByText("Clients")).toHaveLength(1);
});

test("pinned chats get their own group and offer Unpin from the row menu", () => {
  const pinnedThread = shellThread(
    "pinned-long-title",
    "Create me a sonnet and make it significantly longer",
    { pinned: true },
  );
  const recentThread = shellThread("recent-thread", "Budget notes");

  renderShell(cloneData(), vi.fn(), vi.fn(), [pinnedThread, recentThread]);

  const pinnedGroup = screen.getByRole("group", { name: "Pinned" });
  const row = within(pinnedGroup).getByText(pinnedThread.title).closest(".chat-row");
  expect(row).toHaveClass("is-pinned");
  // With a pinned group above it, the recent list is labelled too.
  expect(within(screen.getByRole("group", { name: "Recent" })).getByText("Budget notes")).toBeInTheDocument();

  fireEvent.click(within(row as HTMLElement).getByRole("button", { name: `More actions for ${pinnedThread.title}` }));
  expect(screen.getByRole("menuitem", { name: "Unpin chat" })).toBeInTheDocument();
});

test("chat previews show every prompt and output, reset to the top, and omit thinking traces", () => {
  const previewThread = shellThread("thread-rich-preview", "Rich preview", {
    messages: [
      {
        id: "preview-prompt",
        role: "user",
        content: "Summarize the launch plan with a visual.",
        createdAt: "9:00 AM",
        status: "ok",
      },
      {
        id: "preview-response",
        role: "assistant",
        content:
          '<think>Compare every internal option before answering.</think>\n\n## Launch plan\nShip the verified path. [Read more](https://example.com)\n\n![Launch chart](/api/chat/generated-images/launch.png "Launch chart")\n\n```mermaid\nflowchart LR\n  Build --> Verify\n```',
        createdAt: "9:01 AM",
        status: "ok",
      },
      {
        id: "preview-follow-up",
        role: "user",
        content: "What should happen after verification?",
        createdAt: "9:02 AM",
        status: "ok",
      },
      {
        id: "preview-follow-up-response",
        role: "assistant",
        content: "<thinking>Keep this planning trace private.</thinking>\n\nRelease the verified build, then monitor health.",
        createdAt: "9:03 AM",
        status: "ok",
      },
    ],
  });

  renderShell(cloneData(), vi.fn(), vi.fn(), [previewThread]);
  const trigger = screen.getByRole("button", { name: "Rich preview" });
  fireEvent.focus(trigger);

  const preview = document.querySelector(".chat-hover-preview") as HTMLElement;
  const scroll = preview.querySelector(".chat-hover-preview-scroll") as HTMLDivElement;
  expect(preview).toBeInTheDocument();
  expect(within(preview).getByText("Prompt 1")).toBeInTheDocument();
  expect(within(preview).getByText("Output 1")).toBeInTheDocument();
  expect(within(preview).getByText("Prompt 2")).toBeInTheDocument();
  expect(within(preview).getByText("Output 2")).toBeInTheDocument();
  expect(within(preview).getByText("Launch plan")).toBeInTheDocument();
  expect(within(preview).getByText("What should happen after verification?")).toBeInTheDocument();
  expect(within(preview).getByText("Release the verified build, then monitor health.")).toBeInTheDocument();
  expect(within(preview).getByAltText("Launch chart")).toBeInTheDocument();
  expect(preview.querySelector(".md-diagram-panel")).toBeInTheDocument();
  expect(preview.querySelector(".chat-hover-preview-meta")).toHaveTextContent("Visuals in chat");
  expect(within(preview).queryByText(/Compare every internal option/)).not.toBeInTheDocument();
  expect(within(preview).queryByText(/Keep this planning trace private/)).not.toBeInTheDocument();
  expect(within(preview).queryByRole("button")).not.toBeInTheDocument();
  expect(within(preview).queryByRole("link")).not.toBeInTheDocument();

  scroll.scrollTop = 240;
  expect(preview.querySelectorAll(".chat-hover-preview-scroll")).toHaveLength(1);
  expect(preview.querySelector(".chat-hover-preview-scrollbar")).not.toBeInTheDocument();

  fireEvent.keyDown(window, { key: "Escape" });
  expect(document.querySelector(".chat-hover-preview")).not.toBeInTheDocument();
  fireEvent.focus(trigger);
  expect((document.querySelector(".chat-hover-preview-scroll") as HTMLDivElement).scrollTop).toBe(0);
});

test("chat previews open after a deliberate hover delay and stay closed for a passing pointer", () => {
  vi.useFakeTimers();
  try {
    const previewThread = shellThread("thread-hover-preview", "Hover preview", {
      messages: [
        { id: "hover-prompt", role: "user", content: "What is this chat about?", createdAt: "9:00 AM", status: "ok" },
        { id: "hover-response", role: "assistant", content: "A concise hover summary.", createdAt: "9:01 AM", status: "ok" },
      ],
    });

    renderShell(cloneData(), vi.fn(), vi.fn(), [previewThread]);
    const trigger = screen.getByRole("button", { name: "Hover preview" });

    fireEvent.mouseEnter(trigger);
    act(() => vi.advanceTimersByTime(419));
    expect(document.querySelector(".chat-hover-preview")).not.toBeInTheDocument();

    act(() => vi.advanceTimersByTime(1));
    expect(within(document.querySelector(".chat-hover-preview") as HTMLElement).getByText("A concise hover summary.")).toBeInTheDocument();

    fireEvent.mouseLeave(trigger);
    act(() => vi.advanceTimersByTime(140));
    expect(document.querySelector(".chat-hover-preview")).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

test("the same chat preview is available in all-chat and archive listings", () => {
  const activeThreads = Array.from({ length: 5 }, (_, index) =>
    shellThread(`preview-active-${index + 1}`, `Preview active ${index + 1}`, {
      messages: [
        { id: `active-${index + 1}-prompt`, role: "user", content: `Question ${index + 1}`, createdAt: "9:00 AM", status: "ok" },
        { id: `active-${index + 1}-reply`, role: "assistant", content: `Answer ${index + 1}`, createdAt: "9:01 AM", status: "ok" },
      ],
    }),
  );
  const archivedThread = shellThread("preview-archived", "Preview archived", {
    archived: true,
    messages: [
      { id: "archived-prompt", role: "user", content: "Archived question", createdAt: "8:00 AM", status: "ok" },
      { id: "archived-reply", role: "assistant", content: "Archived answer", createdAt: "8:01 AM", status: "ok" },
    ],
  });

  renderShell(cloneData(), vi.fn(), vi.fn(), [...activeThreads, archivedThread]);
  const sidebar = document.querySelector(".sidebar") as HTMLElement;
  fireEvent.click(within(sidebar).getByRole("button", { name: "View all chats" }));

  const allChats = screen.getByRole("dialog", { name: "All chats" });
  fireEvent.focus(within(allChats).getByRole("button", { name: "Preview active 1" }));
  expect(within(document.querySelector(".chat-hover-preview") as HTMLElement).getByText("Answer 1")).toBeInTheDocument();
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.click(within(allChats).getByRole("button", { name: "Close" }));

  fireEvent.click(screen.getByRole("button", { name: /Account:/ }));
  fireEvent.click(screen.getByRole("button", { name: "View archived chats" }));
  const archivedSummary = screen.getByText("Preview archived").closest(".account-archived-summary") as HTMLElement;
  fireEvent.focus(archivedSummary);
  expect(within(document.querySelector(".chat-hover-preview") as HTMLElement).getByText("Archived answer")).toBeInTheDocument();
});

function shellThread(id: string, title: string, overrides: Partial<ChatThread> = {}): ChatThread {
  return {
    id,
    tenant_id: "tenant-example",
    owner_user_id: "user-admin",
    title,
    model_id: "openrouter-openai-gpt-4o-mini",
    group_id: "group-litigation",
    pinned: false,
    archived: false,
    folder_id: null,
    used_agent: false,
    updated_at: "Just now",
    messages: [{ id: `${id}-msg`, role: "user", content: title, createdAt: "9:00 AM", status: "ok" }],
    ...overrides,
  };
}

test("account drawer archived section restores and permanently deletes chats", () => {
  const onRestoreThread = vi.fn();
  const onDeleteThread = vi.fn();
  const archivedThread = shellThread("thread-archived", "Archived matter", { archived: true });

  renderShell(
    cloneData(),
    vi.fn(),
    vi.fn(),
    [archivedThread],
    null,
    vi.fn(),
    "TENANT_ADMIN",
    undefined,
    vi.fn(),
    vi.fn(),
    "chat",
    { onRestoreThread, onDeleteThread },
  );
  fireEvent.click(screen.getByText("Alex Morgan"));

  expect(screen.getByText("Archived chats")).toBeInTheDocument();
  expect(screen.queryByText("Archived matter")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "View archived chats" }));
  expect(screen.getByText("Archived matter")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Restore Archived matter" }));
  expect(onRestoreThread).toHaveBeenCalledWith("thread-archived");

  fireEvent.click(screen.getByRole("button", { name: "Permanently delete Archived matter" }));
  expect(
    screen.getByText('Permanently delete "Archived matter"? This removes the full conversation and cannot be undone.'),
  ).toBeInTheDocument();
  expect(onDeleteThread).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Delete Archived matter forever" }));
  expect(onDeleteThread).toHaveBeenCalledWith("thread-archived");
});

test("help drawer lists the user guide playlist and opens a walkthrough", async () => {
  renderShell(cloneData());
  fireEvent.click(screen.getByRole("button", { name: "Help" }));

  expect(await screen.findByText("Start chatting")).toBeInTheDocument();
  expect(screen.getByText("Follow the work trace and act on replies")).toBeInTheDocument();
  expect(screen.getByText("Symbol shortcuts: / @ # $ >")).toBeInTheDocument();
  expect(screen.getByText("Attach files and sources")).toBeInTheDocument();
  expect(screen.getByText("Knowledge, Web, Agent, and reply settings")).toBeInTheDocument();
  expect(screen.getByText("Session details and context")).toBeInTheDocument();
  expect(screen.getByText("Draft documents")).toBeInTheDocument();
  expect(screen.getByText("Hand a chat request to Drafts")).toBeInTheDocument();
  expect(screen.getByText("Open a Word or PDF file and keep its formatting")).toBeInTheDocument();
  expect(screen.getByText("Start from a template and set the page layout")).toBeInTheDocument();
  expect(screen.getByText("Edit slides: layouts, pictures, and text")).toBeInTheDocument();
  expect(screen.getByText("Agent profiles")).toBeInTheDocument();
  expect(screen.getByText("Knowledge bases")).toBeInTheDocument();
  expect(screen.getByText("Tools and the Library")).toBeInTheDocument();
  expect(screen.getByText("Scheduled automations")).toBeInTheDocument();
  expect(screen.getByText("Preview chats at a glance")).toBeInTheDocument();
  expect(screen.getByText("Personal data in your chats")).toBeInTheDocument();
  expect(screen.getByText("Hover any listed chat to read its prompts and outputs in a compact, scrollable preview.")).toBeInTheDocument();
  expect(screen.getByText("Personalization memory")).toBeInTheDocument();
  expect(
    screen.getByText("Save preferences in plain English, recall them in later sessions, and stay in control."),
  ).toBeInTheDocument();
  expect(screen.getByText("Organize and find your work")).toBeInTheDocument();
  expect(screen.getByText("Report a problem and follow it up")).toBeInTheDocument();

  const guidePdf = screen.getByRole("link", { name: /User guide \(PDF\)/ });
  expect(guidePdf).toHaveAttribute("href", "/docs/aperture-user-guide.pdf");
  expect(guidePdf).toHaveAttribute("download");

  fireEvent.click(screen.getByRole("button", { name: /^Preview chats at a glance/ }));
  const dialog = await screen.findByRole("dialog", { name: "Preview chats at a glance" });
  expect(within(dialog).getByTestId("remotion-player")).toBeInTheDocument();
  expect(within(dialog).getByText("Transcript")).toBeInTheDocument();
  expect(within(dialog).getByText("Preview opened")).toBeInTheDocument();
  expect(within(dialog).getByRole("tab", { name: "Step by step" })).toBeInTheDocument();
});

function renderShell(
  data: BootstrapData,
  onViewChange = vi.fn(),
  onNewChat = vi.fn(),
  threads: ChatThread[] = [],
  viewAsRole: Role | null = null,
  onViewAsRoleChange = vi.fn(),
  actualRole: Role = data.me.role,
  onSignOut?: () => void,
  onArchiveThread = vi.fn(),
  onMoveThreadToFolder = vi.fn(),
  currentView: ViewKey = "chat",
  accountHandlers: {
    onProfileUpdate?: ComponentProps<typeof AppShell>["onProfileUpdate"];
    onPasswordUpdate?: ComponentProps<typeof AppShell>["onPasswordUpdate"];
    onApiKeyLoad?: ComponentProps<typeof AppShell>["onApiKeyLoad"];
    onApiKeyCreate?: ComponentProps<typeof AppShell>["onApiKeyCreate"];
    onApiKeyRevoke?: ComponentProps<typeof AppShell>["onApiKeyRevoke"];
    onRestoreThread?: (id: string) => void;
    onDeleteThread?: (id: string) => unknown;
    onOpenChat?: (id: string) => void;
    onNavigate?: ComponentProps<typeof AppShell>["onNavigate"];
  } = {},
) {
  return render(
    <AppShell
      data={data}
      actualRole={actualRole}
      viewAsRole={viewAsRole}
      onViewAsRoleChange={onViewAsRoleChange}
      currentView={currentView}
      onViewChange={onViewChange}
      darkMode={false}
      onToggleDarkMode={vi.fn()}
      threads={threads}
      activeChatId="chat-new"
      onOpenChat={accountHandlers.onOpenChat ?? vi.fn()}
      onNavigate={accountHandlers.onNavigate}
      onNewChat={onNewChat}
      onTogglePin={vi.fn()}
      onArchiveThread={onArchiveThread}
      onRestoreThread={accountHandlers.onRestoreThread ?? vi.fn()}
      onDeleteThread={accountHandlers.onDeleteThread ?? vi.fn()}
      onMoveThreadToFolder={onMoveThreadToFolder}
      onSignOut={onSignOut}
      onProfileUpdate={accountHandlers.onProfileUpdate}
      onPasswordUpdate={accountHandlers.onPasswordUpdate}
      onApiKeyLoad={accountHandlers.onApiKeyLoad}
      onApiKeyCreate={accountHandlers.onApiKeyCreate}
      onApiKeyRevoke={accountHandlers.onApiKeyRevoke}
    >
      <main>Workspace</main>
    </AppShell>,
  );
}

function openFolderMenu(name: string) {
  const trigger = screen.getByRole("button", { name: `More actions for the folder ${name}` });
  fireEvent.click(trigger);
  return trigger;
}

function chooseInFolderMenu(name: string, label: string) {
  openFolderMenu(name);
  fireEvent.click(screen.getByRole("menuitem", { name: label }));
}

function cloneData(): BootstrapData {
  return structuredClone(sampleData) as BootstrapData;
}

test("account drawers trap keyboard focus and restore the entry point on Escape", () => {
  renderShell(cloneData());
  const entry = screen.getByRole("button", { name: /Account: Alex Morgan/ });
  entry.focus();
  fireEvent.click(entry);
  const dialog = screen.getByRole("dialog", { name: "Account" });
  const close = within(dialog).getByRole("button", { name: "Close", exact: true });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: "Escape", isComposing: true, keyCode: 229 });
  expect(dialog).toBeInTheDocument();
  fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
  expect(dialog.contains(document.activeElement)).toBe(true);
  expect(close).not.toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Tab" });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Account" })).not.toBeInTheDocument();
  expect(entry).toHaveFocus();
});

test("mobile navigation hides offscreen controls and closes with Escape", () => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  renderShell(cloneData());
  const sidebar = document.querySelector(".sidebar")!;
  expect(sidebar).toHaveAttribute("inert");
  const entry = screen.getByRole("button", { name: "Open menu" });
  entry.focus();
  fireEvent.click(entry);
  expect(screen.getByRole("dialog", { name: "Navigation" })).not.toHaveAttribute("inert");
  expect(document.getElementById("workspace-content")).toHaveAttribute("inert");
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(sidebar).toHaveAttribute("inert");
  expect(entry).toHaveFocus();
});

test("sidebar width supports keyboard resizing within its bounds", () => {
  renderShell(cloneData());
  const handle = screen.getByRole("button", { name: "Resize sidebar" });
  fireEvent.keyDown(handle, { key: "End" });
  expect(window.localStorage.getItem("aperture-sidebar-width")).toBe("340");
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  expect(window.localStorage.getItem("aperture-sidebar-width")).toBe("340");
  fireEvent.keyDown(handle, { key: "Home" });
  expect(window.localStorage.getItem("aperture-sidebar-width")).toBe("208");
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  expect(window.localStorage.getItem("aperture-sidebar-width")).toBe("224");
});

test("dragging the sidebar edge saves the width once, where the drag ends", () => {
  renderShell(cloneData());
  const setItem = vi.spyOn(window.localStorage, "setItem");
  const widthWrites = () => setItem.mock.calls.filter(([key]) => key === "aperture-sidebar-width");
  fireEvent.mouseDown(screen.getByRole("button", { name: "Resize sidebar" }));
  for (const clientX of [230, 250, 270, 290, 310]) fireEvent.mouseMove(window, { clientX });
  expect(widthWrites()).toHaveLength(0);
  fireEvent.mouseUp(window);
  expect(widthWrites()).toEqual([["aperture-sidebar-width", "310"]]);
  expect(screen.getByRole("button", { name: "Resize sidebar" })).toHaveAttribute(
    "aria-description",
    expect.stringContaining("310 pixels wide"),
  );
});

test("switching accounts never writes the previous user's folders into the next account", () => {
  const first = cloneData();
  const second = cloneData();
  second.me.id = "user-second";
  const firstFolder = { id: "folder-first", name: "First private folder", created_at: "2026-09-01" };
  const secondFolder = { id: "folder-second", name: "Second private folder", created_at: "2026-09-02" };
  localStorage.setItem(`aperture-chat-folders-${first.me.id}`, JSON.stringify([firstFolder]));
  localStorage.setItem(`aperture-chat-folders-${second.me.id}`, JSON.stringify([secondFolder]));
  localStorage.setItem(`aperture-chat-read-v1-${first.me.id}`, JSON.stringify({ firstThread: 100 }));
  localStorage.setItem(`aperture-chat-read-v1-${second.me.id}`, JSON.stringify({ secondThread: 200 }));
  const writes = vi.spyOn(Storage.prototype, "setItem");
  const shell = (data: BootstrapData) => <AppShell
    data={data} actualRole={data.me.role} viewAsRole={null} onViewAsRoleChange={vi.fn()}
    currentView="chat" onViewChange={vi.fn()} darkMode={false} onToggleDarkMode={vi.fn()}
    threads={[]} activeChatId="chat-new" onOpenChat={vi.fn()} onNewChat={vi.fn()}
    onTogglePin={vi.fn()} onArchiveThread={vi.fn()} onRestoreThread={vi.fn()}
    onDeleteThread={vi.fn()} onMoveThreadToFolder={vi.fn()}
  ><div>Workspace</div></AppShell>;
  const { rerender } = render(shell(first));
  writes.mockClear();
  rerender(shell(second));
  expect(writes.mock.calls.filter(([key]) => key.endsWith(second.me.id)).every(([, value]) =>
    !value.includes("folder-first"),
  )).toBe(true);
  expect(JSON.parse(localStorage.getItem(`aperture-chat-folders-${second.me.id}`)!)).toEqual([secondFolder]);
  // Read positions now live on the server; the old browser-only copies are cleared.
  expect(localStorage.getItem(`aperture-chat-read-v1-${second.me.id}`)).toBeNull();
  writes.mockRestore();
});

test("Cmd/Ctrl+K opens conversation-first search and Escape closes it", () => {
  renderShell(cloneData());

  expect(screen.queryByRole("dialog", { name: "Search past work" })).not.toBeInTheDocument();
  fireEvent.keyDown(window, { key: "k", metaKey: true });

  const dialog = screen.getByRole("dialog", { name: "Search past work" });
  const input = within(dialog).getByRole("combobox");
  expect(input).toHaveFocus();
  expect(within(dialog).getByText("Find something from a previous conversation")).toBeInTheDocument();
  expect(within(dialog).getByText(/Archived chats are included/)).toBeInTheDocument();
  // The empty palette now offers role-gated commands, never search results.
  const commandGroup = within(dialog).getByRole("group", { name: "Commands" });
  expect(within(commandGroup).getAllByRole("option").length).toBeGreaterThan(0);
  expect(within(dialog).queryByRole("group", { name: "Recent" })).not.toBeInTheDocument();
  // Empty query never fires a search request.
  expect(vi.mocked(globalThis.fetch).mock.calls.map(([input]) => String(input)).filter((url) => url.includes("/search"))).toEqual([]);

  fireEvent.keyDown(input, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Search past work" })).not.toBeInTheDocument();
});

test("Review is offered only to people whose groups can use knowledge", () => {
  const data = cloneData();
  data.me = { ...data.me, role: "USER" };
  data.groups = data.groups.map((group) => ({ ...group, permissions: { ...group.permissions, knowledge_access: false } }));
  renderShell(data);

  const primaryNav = screen.getByRole("navigation", { name: "Primary" });
  expect(within(primaryNav).queryByRole("link", { name: "Review" })).not.toBeInTheDocument();
  expect(within(primaryNav).getByRole("link", { name: "Library" })).toBeInTheDocument();
});

async function openFromSearch(title: string, navigation: Record<string, string>) {
  const onNavigate = vi.fn();
  vi.mocked(globalThis.fetch).mockImplementation(async (input) =>
    String(input).includes("/api/search")
      ? new Response(
          JSON.stringify({
            query: "lease",
            sections: [
              { kind: "review", title: "Found", results: [{ id: "hit", kind: "review", title, snippet: "", score: 5, navigation, metadata: {} }] },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )
      : new Response(JSON.stringify({ detail: "Not here." }), { status: 404, headers: { "Content-Type": "application/json" } }),
  );
  renderShell(
    cloneData(), vi.fn(), vi.fn(), [], null, vi.fn(), "TENANT_ADMIN", undefined, vi.fn(), vi.fn(), "chat", { onNavigate },
  );
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  const dialog = screen.getByRole("dialog", { name: "Search past work" });
  fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: "lease" } });
  fireEvent.click(await within(dialog).findByRole("option", { name: new RegExp(title) }));
  return onNavigate;
}

test.each([
  ["a review", { view: "review", matrix_id: "review-7" }, { kind: "review", reviewId: "review-7" }],
  ["an agent", { view: "agents", agent_profile_id: "agent-7" }, { kind: "agents", section: "agents", itemId: "agent-7" }],
  ["an automation", { view: "automations", automation_id: "auto-7" }, { kind: "agents", section: "automations", itemId: "auto-7" }],
  ["a knowledge base", { view: "library", knowledge_config_id: "base-7" }, { kind: "library", section: "knowledge", itemId: "base-7" }],
])("%s found in search opens itself, not the list it is in", async (_name, navigation, route) => {
  const onNavigate = await openFromSearch("Lease terms", navigation);
  expect(onNavigate).toHaveBeenCalledWith(route);
});

test("a document found in search opens over the page, at the page that matched", async () => {
  const onNavigate = await openFromSearch("Main Street Lease.pdf", {
    view: "library", knowledge_config_id: "base-7", document_id: "document-7", chunk_id: "chunk-7", page: "3",
  });
  await waitFor(() =>
    expect(vi.mocked(globalThis.fetch).mock.calls.map(([url]) => String(url))).toContainEqual(
      expect.stringMatching(/base-7.*document-7.*chunk-7/),
    ),
  );
  expect(onNavigate).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog", { name: "Search past work" })).not.toBeInTheDocument();
});

test("sidebar Search entry opens retrieval instead of duplicating page navigation", () => {
  renderShell(cloneData());

  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  const dialog = screen.getByRole("dialog", { name: "Search past work" });

  expect(within(dialog).getByPlaceholderText("Search chat titles and message text…")).toHaveFocus();
  expect(within(dialog).queryByRole("group", { name: "Go to" })).not.toBeInTheDocument();
});

test("palette chat results route through the shell's open-chat handler", async () => {
  const onOpenChat = vi.fn();
  vi.mocked(globalThis.fetch).mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          query: "pricing",
          sections: [
            {
              kind: "chat",
              title: "Chats",
              results: [
                {
                  id: "thread-pricing",
                  kind: "chat",
                  title: "Pricing analysis",
                  snippet: "…pricing follows the rate card…",
                  score: 5,
                  navigation: { view: "chat", thread_id: "thread-pricing" },
                  metadata: {},
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  );

  renderShell(
    cloneData(),
    vi.fn(),
    vi.fn(),
    [],
    null,
    vi.fn(),
    "TENANT_ADMIN",
    undefined,
    vi.fn(),
    vi.fn(),
    "chat",
    { onOpenChat },
  );

  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  const dialog = screen.getByRole("dialog", { name: "Search past work" });
  fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: "pricing" } });

  fireEvent.click(await within(dialog).findByRole("option", { name: /Pricing analysis/ }));

  expect(onOpenChat).toHaveBeenCalledWith("thread-pricing");
  expect(screen.queryByRole("dialog", { name: "Search past work" })).not.toBeInTheDocument();
});

test("all-chats drawer filter narrows threads by title without inventing results", () => {
  const recentThreads = Array.from({ length: 5 }, (_, index) =>
    shellThread(`recent-${index + 1}`, `Recent matter ${index + 1}`),
  );
  const pricingThread = shellThread("thread-pricing", "Pricing analysis");

  renderShell(cloneData(), vi.fn(), vi.fn(), [...recentThreads, pricingThread]);

  const sidebar = document.querySelector(".sidebar") as HTMLElement;
  fireEvent.click(within(sidebar).getByRole("button", { name: "View all chats" }));

  const drawerDialog = screen.getByRole("dialog", { name: "All chats" });
  const filterInput = within(drawerDialog).getByLabelText("Filter chats by title");
  expect(within(drawerDialog).getByText("Pricing analysis")).toBeInTheDocument();
  expect(within(drawerDialog).getByText("Recent matter 1")).toBeInTheDocument();

  fireEvent.change(filterInput, { target: { value: "pricing" } });
  expect(within(drawerDialog).getByText("Pricing analysis")).toBeInTheDocument();
  expect(within(drawerDialog).queryByText("Recent matter 1")).not.toBeInTheDocument();

  fireEvent.change(filterInput, { target: { value: "zzz" } });
  expect(within(drawerDialog).getByText("No chats match")).toBeInTheDocument();
  expect(within(drawerDialog).queryByText("Pricing analysis")).not.toBeInTheDocument();

  fireEvent.change(filterInput, { target: { value: "" } });
  expect(within(drawerDialog).getByText("Recent matter 5")).toBeInTheDocument();
});

test("all-chats drawer rows carry the same pin, archive, and folder actions as the sidebar", () => {
  const onArchiveThread = vi.fn();
  const onMoveThreadToFolder = vi.fn();
  const recentThreads = Array.from({ length: 5 }, (_, index) =>
    shellThread(`recent-${index + 1}`, `Recent matter ${index + 1}`),
  );

  renderShell(
    cloneData(),
    vi.fn(),
    vi.fn(),
    recentThreads,
    null,
    vi.fn(),
    "TENANT_ADMIN",
    undefined,
    onArchiveThread,
    onMoveThreadToFolder,
  );

  const sidebar = document.querySelector(".sidebar") as HTMLElement;
  fireEvent.click(within(sidebar).getByRole("button", { name: "View all chats" }));

  const drawerDialog = screen.getByRole("dialog", { name: "All chats" });
  expect(within(drawerDialog).getAllByRole("button", { name: "Pin chat" })).toHaveLength(5);

  fireEvent.click(within(drawerDialog).getByRole("button", { name: "Archive Recent matter 2" }));
  expect(onArchiveThread).toHaveBeenCalledWith("recent-2");

  // With no folders yet, the folder action starts folder creation in the
  // sidebar (same as the sidebar rows) and closes the drawer.
  fireEvent.click(
    within(drawerDialog).getByRole("button", { name: "Add Recent matter 3 to a folder" }),
  );
  expect(screen.queryByRole("dialog", { name: "All chats" })).not.toBeInTheDocument();
  expect(within(sidebar).getByLabelText("Folder name")).toBeInTheDocument();
});

test("the platform update row is requested for owners only and shows when a release is newer", async () => {
  const updateStatus = {
    current_version: "v9.0.0",
    latest_version: "v9.1.0",
    update_available: true,
    releases: [
      {
        version: "v9.1.0",
        name: "Aperture Chat v9.1.0",
        url: "https://github.com/Aperture-Chat/Aperture-Chat/releases/tag/v9.1.0",
        published_at: "2026-09-03T10:00:00Z",
        highlights: "- Sidebar upgrades",
        notes: "- Sidebar upgrades",
      },
    ],
    checked_at: "2026-09-03T11:00:00Z",
    check_error: null,
    check_enabled: true,
    repository: "Aperture-Chat/Aperture-Chat",
    releases_page_url: "https://github.com/Aperture-Chat/Aperture-Chat/releases",
    updater: { configured: true, connected: true, run: { phase: "idle", message: "" }, log_tail: "" },
  };
  const requestedUrls: string[] = [];
  vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);
    if (url.endsWith("/api/platform/updates")) {
      return new Response(JSON.stringify(updateStatus), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ detail: "offline" }), { status: 503 });
  });

  // Tenant admins never see the control and the shell never asks for it.
  const adminView = renderShell(cloneData());
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.queryByRole("button", { name: /Update to v9\.1\.0/ })).not.toBeInTheDocument();
  expect(requestedUrls.some((url) => url.includes("/api/platform/updates"))).toBe(false);
  adminView.unmount();

  const ownerData = cloneData();
  ownerData.me = { ...ownerData.me, role: "PLATFORM_OWNER" };
  renderShell(ownerData, vi.fn(), vi.fn(), [], null, vi.fn(), "PLATFORM_OWNER");
  const row = await screen.findByRole("button", { name: /Update to v9\.1\.0/ });
  expect(row.closest(".utility-rows")).not.toBeNull();
});

function mockPlatformUpdateAvailable() {
  const updateCalls: string[] = [];
  vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.includes("/api/platform/updates")) {
      return new Response(JSON.stringify({ detail: "Not found" }), { status: 404 });
    }
    updateCalls.push(url);
    return new Response(
      JSON.stringify({
        current_version: "v9.0.0",
        latest_version: "v9.1.0",
        update_available: true,
        releases: [
          {
            version: "v9.1.0",
            name: "Aperture Chat v9.1.0",
            url: "https://example.test/releases/v9.1.0",
            published_at: "2026-09-03T10:00:00Z",
            highlights: "- Synthetic highlight.",
            notes: "# Aperture Chat v9.1.0",
          },
        ],
        checked_at: "2026-09-03T11:00:00Z",
        check_error: null,
        check_enabled: true,
        repository: "example/aperture",
        releases_page_url: "https://example.test/releases",
        updater: {
          configured: false,
          connected: false,
          last_heartbeat_at: null,
          project: null,
          problem: null,
          run: { phase: "idle", message: "" },
          log_tail: "",
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });
  return updateCalls;
}

test("only platform owners see release update notices; admins, users, and role previews never do", async () => {
  const updateCalls = mockPlatformUpdateAvailable();
  const owner = cloneData();
  owner.me = { ...owner.me, role: "PLATFORM_OWNER" };
  const ownerRender = renderShell(owner);
  expect(await screen.findByText("Release available: v9.1.0")).toBeInTheDocument();
  expect(updateCalls.length).toBeGreaterThan(0);
  ownerRender.unmount();

  // An owner previewing a tenant role sees exactly what that role would: the
  // shell receives the previewed role, so the notice and its polling stop.
  for (const [role, actualRole, viewAsRole] of [
    ["TENANT_ADMIN", "TENANT_ADMIN", null],
    ["USER", "USER", null],
    ["TENANT_ADMIN", "PLATFORM_OWNER", "TENANT_ADMIN"],
    ["USER", "PLATFORM_OWNER", "USER"],
  ] as const) {
    updateCalls.length = 0;
    const data = cloneData();
    data.me = { ...data.me, role };
    const view = renderShell(data, vi.fn(), vi.fn(), [], viewAsRole, vi.fn(), actualRole);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByText(/Release available|Update to v/)).not.toBeInTheDocument();
    expect(updateCalls).toEqual([]);
    view.unmount();
  }
});

test("Escape in a chat row menu closes only the menu inside the mobile navigation drawer", () => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 462 });
  renderShell(cloneData(), vi.fn(), vi.fn(), [shellThread("thread-mobile", "Site visit notes")]);

  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  const drawer = screen.getByRole("dialog", { name: "Navigation" });
  fireEvent.click(within(drawer).getByRole("button", { name: "More actions for Site visit notes" }));
  const menu = screen.getByRole("menu", { name: "Actions for Site visit notes" });

  fireEvent.keyDown(menu, { key: "Escape" });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "Navigation" })).toBeInTheDocument();
});

test("the Chats heading hides and shows the whole history and remembers the choice per account", () => {
  const threads = [shellThread("thread-one", "Launch checklist"), shellThread("thread-two", "Vendor terms")];
  const first = renderShell(cloneData(), vi.fn(), vi.fn(), threads);

  const toggle = screen.getByRole("button", { name: "Chats" });
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(toggle).toHaveAttribute("aria-controls", "sidebar-chat-sections");
  fireEvent.click(toggle);

  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("button", { name: "Launch checklist" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Create chat folder" })).not.toBeInTheDocument();
  expect(toggle).toHaveAttribute("aria-description", "2 chats hidden");
  expect(toggle).toHaveTextContent("2");
  // Search keeps every chat reachable while the list is hidden.
  expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
  expect(window.localStorage.getItem("aperture-sidebar-chats-hidden-user-admin")).toBe("true");
  first.unmount();

  // The next visit on this device starts hidden, and a second click restores the list.
  renderShell(cloneData(), vi.fn(), vi.fn(), threads);
  const restored = screen.getByRole("button", { name: "Chats" });
  expect(restored).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(restored);
  expect(screen.getByRole("button", { name: "Launch checklist" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Create chat folder" })).toBeInTheDocument();
  expect(window.localStorage.getItem("aperture-sidebar-chats-hidden-user-admin")).toBeNull();
});

test("hidden chats still signal unread replies from the Chats heading", () => {
  window.localStorage.setItem("aperture-sidebar-chats-hidden-user-admin", "true");
  const thread = shellThread("thread-unread", "Board prep", { updated_at: "2026-09-01T12:00:00.000Z" });
  const view = renderShell(cloneData(), vi.fn(), vi.fn(), [thread]);
  const toggle = screen.getByRole("button", { name: "Chats" });
  expect(toggle).toHaveAttribute("aria-description", "1 chat hidden");

  // A newer assistant reply than the one this browser has seen marks it unread.
  view.rerender(
    <AppShell
      data={cloneData()}
      actualRole="TENANT_ADMIN"
      viewAsRole={null}
      onViewAsRoleChange={vi.fn()}
      currentView="chat"
      onViewChange={vi.fn()}
      darkMode={false}
      onToggleDarkMode={vi.fn()}
      threads={[{ ...thread, updated_at: "2026-09-02T12:00:00.000Z", messages: [...thread.messages, { id: "reply", role: "assistant", content: "Ready.", createdAt: "9:01 AM", status: "ok" }] }]}
      activeChatId="chat-new"
      onOpenChat={vi.fn()}
      onNewChat={vi.fn()}
      onTogglePin={vi.fn()}
      onArchiveThread={vi.fn()}
      onRestoreThread={vi.fn()}
      onDeleteThread={vi.fn()}
      onMoveThreadToFolder={vi.fn()}
    >
      <main>Workspace</main>
    </AppShell>,
  );
  expect(screen.getByRole("button", { name: "Chats" })).toHaveAttribute(
    "aria-description",
    "1 chat hidden, with unread replies",
  );
});

test("unread dots follow the server read position, and opening or watching a chat records the read", () => {
  const onMarkThreadRead = vi.fn();
  const reply = (id: string) => ({ id, role: "assistant" as const, content: "Done.", createdAt: "9:01 AM", status: "ok" as const });
  const read = shellThread("thread-read", "Quarterly recap", {
    messages: [...shellThread("x", "Quarterly recap").messages, reply("reply-read")],
    last_read_message_id: "reply-read",
  });
  const unread = shellThread("thread-unread", "Automation digest", {
    messages: [...shellThread("y", "Automation digest").messages, reply("reply-new")],
    last_read_message_id: null,
  });
  const props = (activeChatId: string, currentView: ViewKey = "chat") => (
    <AppShell
      data={cloneData()}
      actualRole="TENANT_ADMIN"
      viewAsRole={null}
      onViewAsRoleChange={vi.fn()}
      currentView={currentView}
      onViewChange={vi.fn()}
      darkMode={false}
      onToggleDarkMode={vi.fn()}
      threads={[read, unread]}
      activeChatId={activeChatId}
      onOpenChat={vi.fn()}
      onNewChat={vi.fn()}
      onTogglePin={vi.fn()}
      onArchiveThread={vi.fn()}
      onRestoreThread={vi.fn()}
      onDeleteThread={vi.fn()}
      onMoveThreadToFolder={vi.fn()}
      onMarkThreadRead={onMarkThreadRead}
    >
      <main>Workspace</main>
    </AppShell>
  );
  const { rerender } = render(props("chat-new"));

  const rowFor = (title: string) => screen.getByRole("button", { name: title }).closest(".chat-row") as HTMLElement;
  expect(rowFor("Quarterly recap")).not.toHaveClass("is-unread");
  expect(rowFor("Automation digest")).toHaveClass("is-unread");
  expect(within(rowFor("Automation digest")).getByRole("status", { name: "Unread reply" })).toBeInTheDocument();
  expect(onMarkThreadRead).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Automation digest" }));
  expect(onMarkThreadRead).toHaveBeenCalledWith("thread-unread");

  // A chat that is open elsewhere (for example behind Drafts) is not being read.
  onMarkThreadRead.mockClear();
  rerender(props("thread-unread", "drafts"));
  expect(onMarkThreadRead).not.toHaveBeenCalled();
  // Back on the chat screen, the open conversation is read as it is shown.
  rerender(props("thread-unread", "chat"));
  expect(onMarkThreadRead).toHaveBeenCalledWith("thread-unread");
});
