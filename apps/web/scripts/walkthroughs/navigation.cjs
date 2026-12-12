/* Start from the signed-in workspace. Use an isolated authoring fixture with
 * a working chat model, a saved example conversation, permission to create
 * agents and knowledge bases, and no configured Box or Elastic credentials. */
const account = (page) => page.locator(".account-button");
const section = (page, name) => page.locator(".primary-nav .nav-item").filter({ hasText: name });
const tab = (page, name) => page.getByRole("tab", { name, exact: true });

async function workspace(kit, role) {
  const page = kit.use(await kit.app(role, "/chat"));
  await account(page).waitFor();
  const { shot } = kit;
  await shot("start-workspace");
  await account(page).click();
  await page.locator(".account-drawer-list").waitFor();
  await shot("start-account");
  return page;
}

async function consolePage(kit, role, name) {
  const page = await workspace(kit, role);
  await page.locator(".account-row").filter({ hasText: name }).click();
  await page.locator(".management-console-tabs").waitFor();
  const { shot } = kit;
  await shot("start-console");
  return page;
}

async function previewChat(page, shot) {
  const row = page.locator(".chat-row").first();
  await row.hover();
  await page.locator(".chat-hover-preview").waitFor();
  await shot("start-preview", { keepPointer: true });
  await row.click();
  await page.getByRole("button", { name: "Rename chat", exact: true }).click();
  await page.getByRole("textbox", { name: "Chat name" }).fill("Onboarding buddy checklist");
  await page.getByRole("button", { name: "Save chat name" }).click();
  await page.locator(".workspace-header h1").filter({ hasText: "Onboarding buddy checklist" }).waitFor();
  await shot("start-renamed");
  await page.locator(".chat-library-toggle").click();
  await page.locator(".chat-library-count").waitFor();
  await shot("start-hidden");
  await page.locator(".chat-library-toggle").click();
}

async function openConnector(page, name) {
  const row = page.locator(".connector-config-block").filter({
    has: page.locator(".connector-row-name").filter({ hasText: name }),
  }).first();
  await row.getByRole("button", { name: "Configure" }).click();
  await row.locator(".connector-config-form").evaluate((el) => el.scrollIntoView({ block: "center" }));
}

module.exports = {
  "user-navigation": {
    role: "user",
    description: "Find chat, Drafts, Library, Agents and account controls.",
    frames: ["user/start-workspace", "user/start-account", "user/start-drafts", "user/start-library",
      "user/start-agents", "user/start-preview", "user/start-renamed", "user/start-hidden"],
    async run(kit) {
      const { shot } = kit;
      const page = await workspace(kit, "user");
      await page.keyboard.press("Escape");
      await previewChat(page, shot);
      await section(page, "Drafts").click();
      await page.locator(".draft-command-box").waitFor();
      await shot("start-drafts");
      await section(page, "Library").click();
      await page.getByRole("button", { name: /New knowledge base/i }).first().waitFor();
      await shot("start-library");
      await section(page, "Agents").click();
      await page.getByRole("button", { name: /New Agent/i }).first().waitFor();
      await shot("start-agents");
    },
  },
  "admin-navigation": {
    role: "admin",
    description: "Open Admin console and inspect the empty connector forms.",
    frames: ["admin/start-workspace", "admin/start-account", "admin/start-console", "admin/start-box", "admin/start-web"],
    async run(kit) {
      const { shot } = kit;
      const page = await consolePage(kit, "admin", "Admin console");
      await tab(page, "Connections").click();
      await openConnector(page, "Box");
      await shot("start-box");
      await openConnector(page, "Web Search");
      await shot("start-web");
    },
  },
  "owner-navigation": {
    role: "owner",
    description: "Open Platform owner console, find Elastic Analytics and switch to Admin console.",
    frames: ["owner/start-workspace", "owner/start-account", "owner/start-console", "owner/start-settings",
      "owner/start-elastic", "owner/start-key-help", "owner/start-admin"],
    async run(kit) {
      const { shot } = kit;
      const page = await consolePage(kit, "owner", "Platform owner console");
      const panel = page.locator(".elastic-settings-panel");
      const toggle = panel.locator(".panel-collapse-button").first();
      await toggle.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await shot("start-settings");
      if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
      await panel.locator(".elastic-section").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
      await shot("start-elastic");
      await panel.locator(".elastic-key-help summary").click();
      await panel.locator(".elastic-key-help").evaluate((el) => el.scrollIntoView({ block: "center" }));
      await shot("start-key-help");
      await account(page).click();
      await page.locator(".account-row").filter({ hasText: "Admin console" }).click();
      await tab(page, "Users").waitFor();
      await shot("start-admin");
    },
  },
};
