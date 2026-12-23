import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { BootstrapData, ToolConfig } from "../lib/types";
import { audienceFromTool, audienceToRequest, buildUpdatePayload, connectionIssues, ToolsLibrary } from "./ToolsLibrary";

type Call = { url: string; method: string; body: Record<string, unknown> | null };

let currentData: BootstrapData;
let calls: Call[];
let respond: (call: Call) => Response | Promise<Response>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Echo a PATCH/POST back as the API's ToolConfigRecord for `tool`. */
function recordFor(tool: ToolConfig, body: Record<string, unknown> = {}) {
  const settings = {
    description: tool.description,
    transport: tool.transport,
    auth_type: tool.auth_type,
    client_id: tool.client_id,
    oauth_authorization_url: tool.oauth_authorization_url,
    oauth_token_url: tool.oauth_token_url,
    command: tool.command,
    args: tool.args,
    scopes: tool.scopes,
    hermes_companion: tool.hermes_companion,
    runtime_invocations: tool.runtime_invocations,
    ...((body.settings as Record<string, unknown>) ?? {}),
  };
  return {
    id: tool.id,
    tenant_id: "tenant-example",
    name: (body.name as string) ?? tool.name,
    tool_type: tool.type,
    endpoint_url: (body.endpoint_url as string) ?? tool.endpoint ?? null,
    enabled: (body.enabled as boolean) ?? tool.enabled,
    approval_required: (body.approval_required as boolean) ?? tool.approval_required,
    allowed_group_ids: (body.allowed_group_ids as string[]) ?? tool.allowed_group_ids,
    owner_user_id: tool.owner_user_id ?? null,
    created_by_user_id: tool.created_by_user_id ?? null,
    only_me: (body.only_me as boolean) ?? Boolean(tool.only_me),
    secret_set: Boolean(tool.secret_set),
    settings: Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined)),
  };
}

const httpTool: ToolConfig = {
  id: "tool-docs-http",
  name: "Docs Search",
  description: "Searches the internal docs site.",
  type: "mcp",
  status: "ready",
  enabled: false,
  approval_required: true,
  allowed_group_ids: [],
  scopes: [],
  connected_model_ids: [],
  endpoint: "https://mcp.example.com/mcp",
  transport: "http",
  auth_type: "none",
  runtime_invocations: [{ tool_name: "search", label: "Docs search", arguments: { q: "{{query}}" } }],
};

const oauthTool: ToolConfig = {
  ...httpTool,
  id: "tool-docs-oauth",
  name: "Docs OAuth",
  enabled: true,
  auth_type: "oauth-2.1-static",
  client_id: "client-docs",
  oauth_authorization_url: "https://auth.example.com/authorize",
  oauth_token_url: "https://auth.example.com/token",
  oauth_callback_url: "https://aperture.example.com/api/tools/tool-docs-oauth/oauth/callback",
  oauth_token_stored: false,
};

beforeEach(() => {
  calls = [];
  currentData = { ...sampleData, tools: [...sampleData.tools, httpTool] };
  respond = () => new Response("unexpected request", { status: 500 });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call: Call = {
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
      };
      calls.push(call);
      return respond(call);
    }),
  );
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderTools() {
  function Harness() {
    const [data, setData] = useState(currentData);
    return (
      <div className="library-page">
        <ToolsLibrary
          data={data}
          onDataChange={(updater) =>
            setData((current) => {
              const next = updater(current);
              currentData = next;
              return next;
            })
          }
        />
      </div>
    );
  }
  return render(<Harness />);
}

function card(name: string) {
  return screen.getByRole("article", { name });
}

/** Radix tab triggers activate on mouse down. */
function openTab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }));
}

test("a refused Enable switch reverts and says why", async () => {
  respond = () => json({ detail: "MCP stdio commands are managed at the service level." }, 403);
  renderTools();
  const toggle = within(card("Docs Search")).getByRole("switch", { name: "Turn Docs Search on or off" });
  expect(toggle).toHaveAttribute("aria-checked", "false");
  fireEvent.click(toggle);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn't turn Docs Search on: MCP stdio commands are managed at the service level.",
  );
  expect(within(card("Docs Search")).getByRole("switch", { name: "Turn Docs Search on or off" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  expect(currentData.tools.find((tool) => tool.id === httpTool.id)?.enabled).toBe(false);
  // The switch sends only the enabled flag, never stdio command settings.
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ method: "PATCH", body: { enabled: true } });
});

test("Enable sends only {enabled} and keeps the server's answer", async () => {
  respond = (call) => json(recordFor(httpTool, call.body ?? {}));
  renderTools();
  fireEvent.click(within(card("Docs Search")).getByRole("switch", { name: "Turn Docs Search on or off" }));
  expect(await screen.findByText("Docs Search is on.")).toBeInTheDocument();
  expect(calls[0].body).toEqual({ enabled: true });
  expect(within(card("Docs Search")).getByText("On", { selector: ".ws-badge" })).toBeInTheDocument();
});

test("Add connection saves nothing until the form is submitted, and saves no invented defaults", async () => {
  respond = (call) =>
    json({
      id: "tool-new-1",
      tenant_id: "tenant-example",
      name: call.body?.name,
      tool_type: "mcp",
      endpoint_url: call.body?.endpoint_url,
      enabled: false,
      approval_required: true,
      allowed_group_ids: [],
      owner_user_id: null,
      secret_set: false,
      settings: call.body?.settings,
    }, 201);
  renderTools();
  fireEvent.click(screen.getByRole("button", { name: "Add connection" }));
  const form = screen.getByRole("form", { name: "Add a connection" });
  expect(calls).toHaveLength(0);
  const submit = within(form).getByRole("button", { name: "Add connection" });
  expect(submit).toBeDisabled();
  // Tenant admins cannot configure a command that runs on the server.
  expect(within(form).queryByRole("button", { name: /Local command/ })).not.toBeInTheDocument();

  fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Matter search" } });
  fireEvent.change(within(form).getByLabelText("Server URL"), { target: { value: "mcp://not-a-url" } });
  expect(within(form).getByText("Use a full address starting with https://")).toBeInTheDocument();
  expect(submit).toBeDisabled();
  fireEvent.change(within(form).getByLabelText("Server URL"), { target: { value: "https://mcp.example.com/mcp" } });
  expect(calls).toHaveLength(0);
  fireEvent.click(submit);

  await screen.findByRole("heading", { name: "Matter search" });
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ method: "POST", url: expect.stringContaining("/api/admin/tool-configs") });
  expect(calls[0].body).toEqual({
    name: "Matter search",
    tool_type: "mcp",
    endpoint_url: "https://mcp.example.com/mcp",
    enabled: false,
    approval_required: true,
    allowed_group_ids: [],
    settings: { transport: "http" },
  });
  expect(JSON.stringify(calls[0].body)).not.toMatch(/mcp:\/\/new-tool|tenant\.tool|schema discovery/);
});

test("a failed Add connection keeps the form and the catalog unchanged, and retry opens the saved connection", async () => {
  currentData = { ...currentData, tools: [] };
  let attempts = 0;
  respond = (call) => {
    attempts += 1;
    if (attempts === 1) return json({ detail: "Temporarily unavailable" }, 503);
    return json({
      ...call.body,
      id: "tool-verified",
      tenant_id: "tenant-example",
      owner_user_id: null,
      secret_set: false,
    }, 201);
  };
  renderTools();
  // Empty state offers the same single action.
  fireEvent.click(screen.getByRole("button", { name: "Add connection" }));
  const form = screen.getByRole("form", { name: "Add a connection" });
  fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Matter search" } });
  fireEvent.change(within(form).getByLabelText("Server URL"), { target: { value: "https://mcp.example.com/mcp" } });
  fireEvent.click(within(form).getByRole("button", { name: "Add connection" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't add the connection: Temporarily unavailable");
  expect(currentData.tools).toHaveLength(0);
  expect(within(screen.getByRole("form", { name: "Add a connection" })).getByLabelText("Name")).toHaveValue("Matter search");

  fireEvent.click(within(screen.getByRole("form", { name: "Add a connection" })).getByRole("button", { name: "Add connection" }));
  await waitFor(() => expect(currentData.tools).toHaveLength(1));
  expect(currentData.tools[0]).toMatchObject({ id: "tool-verified", enabled: false });
  expect(await screen.findByRole("heading", { name: "Matter search" })).toBeInTheDocument();
  expect(screen.getByLabelText("Server URL")).toHaveValue("https://mcp.example.com/mcp");
  expect(screen.getByText(/was added and starts off/)).toBeInTheDocument();
});

test("Test and Run are disabled while there are unsaved changes", async () => {
  respond = (call) => json(recordFor(httpTool, call.body ?? {}));
  renderTools();
  fireEvent.click(within(card("Docs Search")).getByRole("button", { name: "Edit Docs Search" }));
  openTab("Test");
  expect(screen.getByRole("button", { name: /Test connection/ })).toBeEnabled();
  expect(screen.getByRole("button", { name: /Run Docs search/ })).toBeEnabled();

  openTab("Connection");
  fireEvent.change(screen.getByLabelText("Server URL"), { target: { value: "https://mcp.example.com/v2" } });
  openTab("Test");
  expect(screen.getByRole("button", { name: /Test connection/ })).toBeDisabled();
  expect(screen.getByRole("button", { name: /Run Docs search/ })).toBeDisabled();
  expect(screen.getByText("Save changes to test them.")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Docs Search saved.");
  // Only the changed field is sent.
  expect(calls[0]).toMatchObject({ method: "PATCH", body: { endpoint_url: "https://mcp.example.com/v2" } });
  expect(Object.keys(calls[0].body ?? {})).toEqual(["endpoint_url"]);
  expect(screen.getByRole("button", { name: /Test connection/ })).toBeEnabled();
});

test("saving a service-managed stdio tool as a tenant admin never sends command settings or a new type", async () => {
  const hermes = sampleData.tools.find((tool) => tool.id === "tool-hermes-agent-mcp")!;
  respond = (call) => json(recordFor(hermes, call.body ?? {}));
  renderTools();
  fireEvent.click(within(card("Hermes Agent MCP")).getByRole("button", { name: "Edit Hermes Agent MCP" }));
  expect(screen.getByLabelText("Command")).toHaveAttribute("readonly");
  // A workspace administrator is pointed to the people who run the service.
  expect(
    screen.getByText("This connection runs a program on Aperture's server. Only your service team can change how it starts."),
  ).toBeInTheDocument();
  expect(document.body).not.toHaveTextContent(/service owner/i);
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Hermes" } });
  openTab("Access & approval");
  fireEvent.click(screen.getByRole("switch", { name: "Available to Hermes companion" }));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Hermes saved.");
  const body = calls[0].body!;
  expect(body).not.toHaveProperty("tool_type");
  expect(body.settings).toEqual({ hermes_companion: false });
  expect(body.settings).not.toHaveProperty("command");
  expect(body.settings).not.toHaveProperty("args");
  expect(body.settings).not.toHaveProperty("transport");
});

test("the Hermes switch is offered only for MCP tools", () => {
  currentData = {
    ...currentData,
    tools: [
      ...currentData.tools,
      { ...httpTool, id: "tool-script", name: "Uppercase", type: "custom_script", endpoint: undefined, transport: undefined },
    ],
  };
  const script = currentData.tools.find((tool) => tool.id === "tool-script")!;
  const { payload } = buildUpdatePayload(
    script,
    {
      name: "Uppercase",
      description: script.description,
      endpoint: "",
      transport: "",
      authType: "none",
      clientId: "",
      oauthAuthorizationUrl: "",
      oauthTokenUrl: "",
      scopesText: "",
      command: "",
      argsText: "",
      runtimeInvocationsText: "",
      secret: "",
      approvalRequired: script.approval_required,
      hermesCompanion: true,
      audience: "everyone",
      allowedGroupIds: [],
    },
    { isOwner: false, isAdmin: true },
  );
  expect(payload).toEqual({});
  renderTools();
  // Script tools are edited in Admin → Tools; the Library never re-types them.
  expect(within(card("Uppercase")).queryByRole("button", { name: "Edit Uppercase" })).not.toBeInTheDocument();
  expect(within(card("Uppercase")).getByText(/Admin → Tools/)).toBeInTheDocument();
});

test("standard users see connections they can use without management controls", () => {
  currentData = {
    ...currentData,
    me: { ...sampleData.users.find((user) => user.id === "user-jane")!, role: "USER", group_ids: ["group-finance"] },
    authoringState: { knowledge_enabled: false, tools_enabled: false },
  };
  renderTools();
  expect(screen.getByText(/Connections are managed by your administrators/)).toBeInTheDocument();
  // Discoverable but grayed out until an administrator grants Can build tools.
  const add = screen.getByRole("button", { name: "Add connection" });
  expect(add).toBeDisabled();
  expect(add).toHaveAttribute("data-tooltip", expect.stringMatching(/Can build tools/));
  expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Edit / })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /More actions/ })).not.toBeInTheDocument();
  // iManage is limited to Litigation and is off, so a Finance user doesn't see it.
  expect(screen.queryByRole("article", { name: "iManage Search MCP" })).not.toBeInTheDocument();
  expect(card("Web Search")).toBeInTheDocument();
});

test("self-authoring users manage their own connections but can't run admin tests", () => {
  const me = { ...sampleData.users.find((user) => user.id === "user-jane")!, role: "USER" as const };
  currentData = {
    ...currentData,
    me,
    authoringState: { knowledge_enabled: false, tools_enabled: true },
    tools: [...currentData.tools, { ...httpTool, id: "tool-mine", name: "My tool", owner_user_id: me.id }],
  };
  renderTools();
  expect(screen.getByRole("button", { name: "Add connection" })).toBeInTheDocument();
  expect(within(card("My tool")).getByText("Only you")).toBeInTheDocument();
  fireEvent.click(within(card("My tool")).getByRole("button", { name: "Edit My tool" }));
  openTab("Test");
  expect(screen.getByRole("button", { name: /Test connection/ })).toBeDisabled();
  expect(screen.getByText("Only administrators can run connection tests.")).toBeInTheDocument();
  openTab("Access & approval");
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.queryByRole("radiogroup", { name: "Who can use it" })).not.toBeInTheDocument();
  expect(screen.getByText(/Sharing with groups is managed by administrators/)).toBeInTheDocument();
});

test("Connect with provider uses the server-signed authorize URL", async () => {
  currentData = { ...currentData, tools: [...currentData.tools, oauthTool] };
  const popup = { closed: false, opener: {} as unknown, location: { href: "" }, close: vi.fn() };
  const openSpy = vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  respond = (call) => {
    if (call.url.includes("/oauth/authorize-url")) {
      return json({
        authorize_url: "https://auth.example.com/authorize?client_id=client-docs&state=server-signed",
        state: "server-signed",
        redirect_uri: oauthTool.oauth_callback_url,
      });
    }
    if (call.url.endsWith("/api/admin/tool-configs")) {
      return json([{ ...recordFor(oauthTool), settings: { ...recordFor(oauthTool).settings, oauth_token_status: "stored" } }]);
    }
    return new Response("unexpected", { status: 500 });
  };
  renderTools();
  expect(within(card("Docs OAuth")).getByText("Needs setup")).toBeInTheDocument();
  fireEvent.click(within(card("Docs OAuth")).getByRole("button", { name: "Edit Docs OAuth" }));
  expect(screen.getByText(/Needs setup:/).closest(".ws-notice")).toHaveTextContent("Not signed in to the provider");
  openTab("Sign-in");
  expect(screen.getByLabelText("Redirect URL")).toHaveValue(oauthTool.oauth_callback_url);
  fireEvent.click(screen.getByRole("button", { name: /Connect with provider/ }));

  await screen.findByText(/Finish signing in in the window that opened/);
  expect(openSpy).toHaveBeenCalledWith("about:blank", "_blank");
  expect(calls[0]).toMatchObject({ method: "GET", url: expect.stringContaining("/api/tools/tool-docs-oauth/oauth/authorize-url") });
  expect(popup.location.href).toBe("https://auth.example.com/authorize?client_id=client-docs&state=server-signed");
  expect(popup.opener).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /Check status/ }));
  expect(await screen.findByText("Connected — signed in")).toBeInTheDocument();
  expect(screen.getByText("Docs OAuth is signed in.")).toBeInTheDocument();
});

test("status reflects real configuration instead of a stored label", () => {
  const imanage = sampleData.tools.find((tool) => tool.id === "tool-imanage-search")!;
  // No transport means a local command, and none is configured.
  expect(connectionIssues(imanage)).toEqual(["No command to run"]);
  expect(connectionIssues(httpTool)).toEqual([]);
  expect(connectionIssues({ ...httpTool, endpoint: "" })).toEqual(["No server URL"]);
  expect(connectionIssues({ ...httpTool, auth_type: "bearer-token", secret_set: false })).toEqual(["No access token saved"]);
  renderTools();
  expect(within(card("iManage Search MCP")).getByText("Needs setup")).toBeInTheDocument();
  expect(within(card("Docs Search")).getByText("Off", { selector: ".ws-badge" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Needs setup/ }));
  expect(screen.queryByRole("article", { name: "Docs Search" })).not.toBeInTheDocument();
  expect(card("iManage Search MCP")).toBeInTheDocument();
});

test("approval copy describes what actually happens", () => {
  renderTools();
  fireEvent.click(within(card("Docs Search")).getByRole("button", { name: "Edit Docs Search" }));
  openTab("Access & approval");
  expect(
    screen.getByText("Before Aperture uses this connection, the person chatting will be asked to approve it."),
  ).toBeInTheDocument();
  expect(screen.queryByText(/automations/i)).not.toBeInTheDocument();
  expect(screen.getByText("Everyone in the workspace can use this connection.")).toBeInTheDocument();
  // No secret is saved, so nothing claims one is being "retained".
  openTab("Sign-in");
  fireEvent.click(screen.getByRole("button", { name: "Access token" }));
  expect(screen.getByLabelText("Access token")).toHaveAttribute("placeholder", "Paste the access token");
  expect(screen.getByText("Not saved")).toBeInTheDocument();
});

test("Hermes connections stay visible but locked for users without the Hermes grant", () => {
  const me = { ...sampleData.users.find((user) => user.id === "user-jane")!, role: "USER" as const };
  const hermes = { ...httpTool, id: "tool-hermes-shared", name: "Hermes Server", enabled: true, hermes_server: true };
  currentData = {
    ...currentData,
    me,
    authoringState: { knowledge_enabled: false, tools_enabled: false, hermes_enabled: false },
    tools: [...currentData.tools, hermes],
  };
  const { unmount } = renderTools();
  expect(within(card("Hermes Server")).getByText("Locked")).toBeInTheDocument();
  expect(within(card("Hermes Server")).getByText(/Needs Hermes approval/)).toBeInTheDocument();
  unmount();

  currentData = { ...currentData, authoringState: { knowledge_enabled: false, tools_enabled: false, hermes_enabled: true } };
  renderTools();
  expect(within(card("Hermes Server")).queryByText("Locked")).not.toBeInTheDocument();
});

test("a standard user's older script can be switched off but only an admin turns it back on", () => {
  const jane = sampleData.users.find((user) => user.id === "user-jane")!;
  const script = { ...httpTool, type: "custom_script" as const, endpoint: undefined, transport: undefined, owner_user_id: jane.id };
  currentData = {
    ...currentData,
    me: { ...jane, role: "USER", group_ids: ["group-finance"] },
    authoringState: { knowledge_enabled: false, tools_enabled: true },
    tools: [
      ...currentData.tools,
      { ...script, id: "tool-old-script", name: "Old script", enabled: false },
      { ...script, id: "tool-live-script", name: "Live script", enabled: true },
    ],
  };
  renderTools();
  expect(within(card("Old script")).getByRole("switch", { name: "Turn Old script on or off" })).toBeDisabled();
  expect(within(card("Live script")).getByRole("switch", { name: "Turn Live script on or off" })).toBeEnabled();
});

/* ---------- Who can use it: Only me / Everyone / Specific groups ---------- */

const mineOnly: ToolConfig = {
  ...httpTool,
  id: "tool-mine-only",
  name: "My matters",
  owner_user_id: "user-admin",
  created_by_user_id: "user-admin",
  only_me: true,
};
const ONLY_CREATOR = "Only the person who created this connection can make it private.";

function openAccess(name: string) {
  fireEvent.click(within(card(name)).getByRole("button", { name: `Edit ${name}` }));
  openTab("Access & approval");
}

function audienceRail() {
  return screen.getByRole("radiogroup", { name: "Who can use it" });
}

test("the audience maps to exactly one request shape", () => {
  expect(audienceToRequest("only", ["group-litigation"])).toEqual({ only_me: true, allowed_group_ids: [] });
  expect(audienceToRequest("everyone", ["group-litigation"])).toEqual({ only_me: false, allowed_group_ids: [] });
  expect(audienceToRequest("groups", ["group-litigation"])).toEqual({ only_me: false, allowed_group_ids: ["group-litigation"] });
  expect(audienceFromTool(mineOnly)).toBe("only");
  expect(audienceFromTool({ ...httpTool, allowed_group_ids: ["group-litigation"] })).toBe("groups");
  expect(audienceFromTool(httpTool)).toBe("everyone");
  expect(audienceFromTool({ ...httpTool, only_me: false })).toBe("everyone");
});

test("choosing Only me sends only_me and clears the groups", async () => {
  const shared = { ...httpTool, allowed_group_ids: ["group-litigation"], created_by_user_id: "user-admin" };
  currentData = { ...currentData, tools: [...sampleData.tools, shared] };
  respond = (call) => json(recordFor(shared, call.body ?? {}));
  renderTools();
  openAccess("Docs Search");
  expect(within(audienceRail()).getByRole("radio", { name: "Specific groups" })).toHaveAttribute("aria-checked", "true");
  expect(screen.getByRole("checkbox", { name: /Litigation/ })).toBeChecked();

  fireEvent.click(within(audienceRail()).getByRole("radio", { name: "Only me" }));
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.getByText("Only you can use this connection.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Docs Search saved.");
  expect(calls[0]).toMatchObject({ method: "PATCH" });
  expect(calls[0].body).toEqual({ only_me: true, allowed_group_ids: [] });
});

test("an Only me connection loads as Only me and can move to specific groups", async () => {
  currentData = { ...currentData, tools: [...sampleData.tools, mineOnly] };
  respond = (call) => json(recordFor(mineOnly, call.body ?? {}));
  renderTools();
  expect(within(card("My matters")).getByText("Only you")).toBeInTheDocument();
  openAccess("My matters");
  expect(within(audienceRail()).getByRole("radio", { name: "Only me" })).toHaveAttribute("aria-checked", "true");
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

  fireEvent.click(within(audienceRail()).getByRole("radio", { name: "Specific groups" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Finance Team/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("My matters saved.");
  expect(calls[0].body).toEqual({ only_me: false, allowed_group_ids: ["group-finance"] });
});

test("Specific groups with no group ticked is not saved as everyone", () => {
  currentData = { ...currentData, tools: [...sampleData.tools, mineOnly] };
  renderTools();
  openAccess("My matters");
  fireEvent.click(within(audienceRail()).getByRole("radio", { name: "Specific groups" }));
  expect(screen.getByText("Select at least one group, or choose Everyone.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(screen.getByRole("status")).toHaveTextContent("Select at least one group, or choose Everyone.");
  expect(calls).toHaveLength(0);
});

test("choosing Everyone sends only_me false with no groups", async () => {
  currentData = { ...currentData, tools: [...sampleData.tools, mineOnly] };
  respond = (call) => json(recordFor(mineOnly, call.body ?? {}));
  renderTools();
  openAccess("My matters");
  fireEvent.click(within(audienceRail()).getByRole("radio", { name: "Everyone" }));
  expect(screen.getByText("Everyone in the workspace can use this connection.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("My matters saved.");
  expect(calls[0].body).toEqual({ only_me: false });
});

test("a platform owner sees whose Only me connection it is and can still change it", async () => {
  const owner = sampleData.users.find((user) => user.id === "user-owner")!;
  currentData = { ...currentData, me: { ...owner, role: "PLATFORM_OWNER" }, tools: [...sampleData.tools, mineOnly] };
  respond = (call) => json(recordFor(mineOnly, call.body ?? {}));
  renderTools();
  expect(within(card("My matters")).getByText("Only Alex Morgan")).toBeInTheDocument();
  openAccess("My matters");
  const onlyAlex = within(audienceRail()).getByRole("radio", { name: "Only Alex Morgan" });
  expect(onlyAlex).toHaveAttribute("aria-checked", "true");
  expect(onlyAlex).toBeEnabled();
  expect(screen.getByText("Only Alex Morgan can use this connection.")).toBeInTheDocument();
  fireEvent.click(within(audienceRail()).getByRole("radio", { name: "Everyone" }));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("My matters saved.");
  expect(calls[0].body).toEqual({ only_me: false });
});

test("another administrator cannot change someone else's Only me connection", () => {
  const theirs = { ...mineOnly, owner_user_id: "user-casey" };
  currentData = { ...currentData, tools: [...sampleData.tools, theirs] };
  renderTools();
  openAccess("My matters");
  for (const radio of within(audienceRail()).getAllByRole("radio")) expect(radio).toBeDisabled();
  expect(screen.getByText("Only Casey Doe can use this connection.")).toBeInTheDocument();
});

test("a person's own private connection keeps the group list for administrators", () => {
  const janes = { ...httpTool, owner_user_id: "user-jane" };
  currentData = { ...currentData, tools: [...sampleData.tools, janes] };
  renderTools();
  expect(within(card("Docs Search")).getByText("Only Jane Smith")).toBeInTheDocument();
  openAccess("Docs Search");
  expect(screen.queryByRole("radiogroup", { name: "Who can use it" })).not.toBeInTheDocument();
  expect(screen.getByText("Leave every group unchecked to keep it private to the person who created it.")).toBeInTheDocument();
});

test("with no groups synced, Only me and Everyone are still offered", () => {
  currentData = { ...currentData, groups: [], tools: [...sampleData.tools, { ...httpTool, created_by_user_id: "user-admin" }] };
  renderTools();
  openAccess("Docs Search");
  const radios = within(audienceRail()).getAllByRole("radio");
  expect(radios.map((radio) => radio.textContent)).toEqual(["Only me", "Everyone"]);
  expect(screen.getByText(/No groups exist yet/)).toBeInTheDocument();
});

test("one synced group is enough to offer Specific groups", () => {
  currentData = {
    ...currentData,
    groups: sampleData.groups.filter((group) => group.id === "group-litigation"),
    tools: [...sampleData.tools, { ...httpTool, created_by_user_id: "user-admin" }],
  };
  renderTools();
  openAccess("Docs Search");
  expect(within(audienceRail()).getAllByRole("radio").map((radio) => radio.textContent)).toEqual([
    "Only me",
    "Everyone",
    "Specific groups",
  ]);
});

test("only the creator, the owner, or a platform owner is offered Only me", () => {
  const byCasey = { ...httpTool, id: "tool-casey", name: "Casey's search", created_by_user_id: "user-casey" };
  const legacy = { ...httpTool, id: "tool-legacy", name: "Old search", created_by_user_id: null };
  currentData = { ...currentData, tools: [...sampleData.tools, byCasey, legacy] };
  const { unmount } = renderTools();
  for (const name of ["Casey's search", "Old search"]) {
    openAccess(name);
    expect(within(audienceRail()).getAllByRole("radio").map((radio) => radio.textContent)).toEqual(["Everyone", "Specific groups"]);
    expect(screen.getByText(ONLY_CREATOR)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to all connections" }));
  }
  unmount();

  const owner = sampleData.users.find((user) => user.id === "user-owner")!;
  currentData = { ...currentData, me: { ...owner, role: "PLATFORM_OWNER" } };
  renderTools();
  openAccess("Old search");
  expect(within(audienceRail()).getByRole("radio", { name: "Only me" })).toBeEnabled();
  expect(screen.queryByText(ONLY_CREATOR)).not.toBeInTheDocument();
});

test("the creator of a shared connection is offered Only me", () => {
  currentData = { ...currentData, tools: [...sampleData.tools, { ...httpTool, created_by_user_id: "user-admin" }] };
  renderTools();
  openAccess("Docs Search");
  expect(within(audienceRail()).getByRole("radio", { name: "Only me" })).toBeEnabled();
  expect(screen.queryByText(ONLY_CREATOR)).not.toBeInTheDocument();
});

test("an administrator can make a new connection Only me before it is first saved", async () => {
  respond = (call) =>
    json({ ...call.body, id: "tool-new-private", tenant_id: "tenant-example", owner_user_id: "user-admin", created_by_user_id: "user-admin", secret_set: false }, 201);
  renderTools();
  fireEvent.click(screen.getByRole("button", { name: "Add connection" }));
  const form = screen.getByRole("form", { name: "Add a connection" });
  fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Private search" } });
  fireEvent.change(within(form).getByLabelText("Server URL"), { target: { value: "https://mcp.example.com/mcp" } });
  const rail = within(form).getByRole("radiogroup", { name: "Who can use it" });
  // Groups are picked on the next screen; up front it is just you or everyone.
  expect(within(rail).getAllByRole("radio").map((radio) => radio.textContent)).toEqual(["Only me", "Everyone"]);
  expect(within(rail).getByRole("radio", { name: "Everyone" })).toHaveAttribute("aria-checked", "true");
  fireEvent.click(within(rail).getByRole("radio", { name: "Only me" }));
  fireEvent.click(within(form).getByRole("button", { name: "Add connection" }));
  await screen.findByRole("heading", { name: "Private search" });
  expect(calls[0].body).toMatchObject({ only_me: true, allowed_group_ids: [] });
  expect(currentData.tools.find((tool) => tool.id === "tool-new-private")?.only_me).toBe(true);
});

test("people adding their own connection are not asked who can use it", () => {
  currentData = {
    ...currentData,
    me: { ...sampleData.users.find((user) => user.id === "user-jane")!, role: "USER" },
    authoringState: { knowledge_enabled: false, tools_enabled: true },
  };
  renderTools();
  fireEvent.click(screen.getByRole("button", { name: "Add connection" }));
  expect(screen.queryByRole("radiogroup", { name: "Who can use it" })).not.toBeInTheDocument();
});

const ADMIN_ONLY_STEPS = /test it|choose who can use it|who will use it|before anyone uses it|access, and approvals/i;
const ADMIN_JOB = "Only an administrator can test or share a connection.";

function asAuthoringUser() {
  const me = { ...sampleData.users.find((user) => user.id === "user-jane")!, role: "USER" as const };
  currentData = { ...currentData, me, tools: [], authoringState: { knowledge_enabled: false, tools_enabled: true } };
  return me;
}

test("a person adding their own connection is not told to test it or to choose who can use it", async () => {
  const me = asAuthoringUser();
  respond = (call) =>
    json({ ...call.body, id: "tool-own", tenant_id: "tenant-example", owner_user_id: me.id, secret_set: false }, 201);
  renderTools();

  // Empty state: what a connection is, the two steps this person can take, and whose job the rest is.
  const empty = screen.getByRole("heading", { name: "Connect your first tool" }).parentElement!;
  expect(empty).toHaveTextContent(
    "A connection links your assistants to external apps and tools using MCP (Model Context Protocol). " +
      "Add the server's address, then turn it on when you are ready. Nothing is saved until you add it. " +
      ADMIN_JOB,
  );
  expect(empty).not.toHaveTextContent(ADMIN_ONLY_STEPS);

  fireEvent.click(screen.getByRole("button", { name: "Add connection" }));
  const form = screen.getByRole("form", { name: "Add a connection" });
  const page = form.parentElement!;
  expect(page).toHaveTextContent("Connect an external tool server (MCP). New connections start turned off and remain private to you.");
  expect(form).toHaveTextContent("Give it a clear name, then tell Aperture where the server is.");
  expect(form).toHaveTextContent(`Sign-in and approvals are set on the next screen. ${ADMIN_JOB}`);
  expect(page).not.toHaveTextContent(ADMIN_ONLY_STEPS);
  // Wording only: this person is still not offered the audience choice.
  expect(within(form).queryByRole("radiogroup", { name: "Who can use it" })).not.toBeInTheDocument();

  fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Matter search" } });
  fireEvent.change(within(form).getByLabelText("Server URL"), { target: { value: "https://mcp.example.com/mcp" } });
  fireEvent.click(within(form).getByRole("button", { name: "Add connection" }));

  const status = await screen.findByText(/Matter search was added and starts off/);
  expect(status).toHaveTextContent(
    `Matter search was added and starts off. Only you can use it — turn it on whenever you're ready to use it in Agent mode. ${ADMIN_JOB}`,
  );
  expect(status).not.toHaveTextContent(ADMIN_ONLY_STEPS);
  // And the test itself is still an administrator's to run.
  openTab("Test");
  expect(screen.getByRole("button", { name: /Test connection/ })).toBeDisabled();
});

test("an administrator adding a connection is still told to test it and choose who can use it", async () => {
  currentData = { ...currentData, tools: [] };
  respond = (call) =>
    json({ ...call.body, id: "tool-shared", tenant_id: "tenant-example", owner_user_id: null, secret_set: false }, 201);
  renderTools();

  expect(screen.getByRole("heading", { name: "Connect your first tool" }).parentElement).toHaveTextContent(
    "A connection links your assistants to external apps and tools using MCP (Model Context Protocol). " +
      "Add the server's address, test it, then choose who can use it. Nothing is saved until you add it.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Add connection" }));
  const form = screen.getByRole("form", { name: "Add a connection" });
  expect(form.parentElement).toHaveTextContent("Connect an external tool server (MCP). New connections start turned off so you can test them before anyone uses them.");
  expect(form).toHaveTextContent("Name it for the people who will use it, then tell Aperture where the server is.");
  expect(form).toHaveTextContent("Sign-in, access, and approvals are set on the next screen.");
  expect(form.parentElement).not.toHaveTextContent(ADMIN_JOB);

  fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Matter search" } });
  fireEvent.change(within(form).getByLabelText("Server URL"), { target: { value: "https://mcp.example.com/mcp" } });
  fireEvent.click(within(form).getByRole("button", { name: "Add connection" }));
  expect(
    await screen.findByText("Matter search was added and starts off. Test it below, choose who can use it, then turn it on."),
  ).toBeInTheDocument();
});

test("the server program hint names the platform owner for everyone else, and keeps the owner's own hint", () => {
  const hermes = sampleData.tools.find((tool) => tool.id === "tool-hermes-agent-mcp")!;
  const lockedHint = "This connection runs a program on Aperture's server. Only the platform owner can change how it starts.";
  const ownerHint = "Separate arguments with commas. The command runs on Aperture's server.";

  currentData = { ...currentData, me: { ...currentData.me, role: "PLATFORM_OWNER" } };
  const owner = renderTools();
  fireEvent.click(within(card("Hermes Agent MCP")).getByRole("button", { name: "Edit Hermes Agent MCP" }));
  expect(screen.getByText(ownerHint)).toBeInTheDocument();
  expect(screen.queryByText(lockedHint)).not.toBeInTheDocument();
  expect(screen.getByLabelText("Command")).not.toHaveAttribute("readonly");
  owner.unmount();

  // A person who was given this connection sees the same true sentence, and still cannot edit it.
  const me = { ...sampleData.users.find((user) => user.id === "user-jane")!, role: "USER" as const };
  currentData = {
    ...currentData,
    me,
    authoringState: { knowledge_enabled: false, tools_enabled: true, hermes_enabled: true },
    tools: [{ ...hermes, owner_user_id: me.id }],
  };
  renderTools();
  fireEvent.click(within(card("Hermes Agent MCP")).getByRole("button", { name: "Edit Hermes Agent MCP" }));
  expect(screen.getByText(lockedHint)).toBeInTheDocument();
  expect(document.body).not.toHaveTextContent(/service owner/i);
  expect(screen.getByLabelText("Command")).toHaveAttribute("readonly");
});
