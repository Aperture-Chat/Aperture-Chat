import { expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { cloudSourceOffered, connectorEnabled } from "./connectors";
import { mapConnectorCatalogWithConfigs } from "./api/bootstrap";
import type { Connector } from "./types";

function connector(id: string, overrides: Partial<Connector> = {}): Connector {
  return {
    ...(sampleData.connectors.find((item) => item.id === "mcp") as Connector),
    id,
    name: id,
    ...overrides,
  };
}

test("connectorEnabled requires both the platform and tenant switches", () => {
  expect(connectorEnabled([connector("mcp")], "mcp")).toBe(true);
  expect(connectorEnabled([connector("mcp", { tenant_enabled: false })], "mcp")).toBe(false);
  expect(connectorEnabled([connector("mcp", { platform_enabled: false })], "mcp")).toBe(false);
  // Ids without a governing switch default to available.
  expect(connectorEnabled([], "mcp")).toBe(true);
});

test("switch connectors keep their catalog state without a tenant config record", () => {
  const mapped = mapConnectorCatalogWithConfigs(
    [
      connector("mcp", { tenant_enabled: false }),
      connector("prompt-library", { tenant_enabled: true }),
      connector("box", { tenant_enabled: true }),
    ],
    [],
  );
  const byId = new Map(mapped.map((item) => [item.id, item]));
  // The admin switch is the record of truth for capability connectors —
  // off stays off and on stays on.
  expect(byId.get("mcp")?.tenant_enabled).toBe(false);
  expect(byId.get("prompt-library")?.tenant_enabled).toBe(true);
  // Credential connectors without a tenant record still read as not set up.
  expect(byId.get("box")?.tenant_enabled).toBe(false);
  expect(byId.get("box")?.auth_status).toBe("needs-admin");
});

function workspaceRecord(connectorId: string, enabled: boolean, hidden = false) {
  return {
    id: `conncfg-${connectorId}`,
    tenant_id: "tenant-example",
    connector_id: connectorId,
    enabled,
    hidden,
    auth_type: "oauth",
    scopes: [],
    settings: {},
    secret_set: true,
    masked_secret: "saved",
  };
}

test("a cloud source is offered unless the workspace hid it, switched it off, or the service closed it", () => {
  const mapped = mapConnectorCatalogWithConfigs(
    [
      connector("google-drive"),
      connector("microsoft-graph"),
      connector("box"),
      connector("imanage", { platform_enabled: false }),
      connector("dropbox"),
    ],
    [
      workspaceRecord("google-drive", true),
      workspaceRecord("microsoft-graph", false),
      workspaceRecord("dropbox", true, true),
    ],
  );

  // Switched on in this workspace.
  expect(cloudSourceOffered(mapped, "google-drive")).toBe(true);
  // The workspace has a record for it and that record is switched off.
  expect(cloudSourceOffered(mapped, "microsoft-graph")).toBe(false);
  // Never set up here: choosing it explains that an administrator must connect it first.
  expect(mapped.find((item) => item.id === "box")?.tenant_config_id).toBeUndefined();
  expect(cloudSourceOffered(mapped, "box")).toBe(true);
  // Closed for every workspace.
  expect(cloudSourceOffered(mapped, "imanage")).toBe(false);
  // Hidden by this workspace's administrators, even though it is switched on.
  expect(cloudSourceOffered(mapped, "dropbox")).toBe(false);
  // A menu entry with no connector behind it stays.
  expect(cloudSourceOffered(mapped, "not-in-the-list")).toBe(true);
});

test("a workspace record that is on does not reopen a source the service closed", () => {
  const mapped = mapConnectorCatalogWithConfigs(
    [connector("box", { platform_enabled: false })],
    [workspaceRecord("box", true)],
  );
  expect(cloudSourceOffered(mapped, "box")).toBe(false);
});
