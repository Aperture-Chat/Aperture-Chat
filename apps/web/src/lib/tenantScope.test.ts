import { describe, expect, it } from "vitest";

import { sampleData } from "../data/sampleData";
import { normalizeBootstrap } from "./api/bootstrap";
import { matterTenantSlug } from "./api/matters";
import { scopedTenantId, scopedTenantSlug, tenantScopeMissing } from "./tenantScope";
import type { User } from "./types";

const owner: User = { ...sampleData.me, id: "user-owner", tenant_id: null, role: "PLATFORM_OWNER", group_ids: [] };
const firmTenant = { ...sampleData.currentTenant, id: "tenant-firm", slug: "firm", name: "Firm" };

describe("the tenant a signed-in session works in", () => {
  it("is none for a platform owner when the server names no tenant (several organizations)", () => {
    const data = normalizeBootstrap({ me: owner, currentTenant: null as never });

    expect(tenantScopeMissing(data)).toBe(true);
    expect(scopedTenantSlug(data)).toBeUndefined();
    expect(scopedTenantId(data)).toBeUndefined();
    expect(matterTenantSlug(data)).toBeUndefined();
  });

  it("is never the bundled sample organization for a real session", () => {
    const data = normalizeBootstrap({ me: owner });

    expect(matterTenantSlug(data)).not.toBe(sampleData.currentTenant.slug);
    expect(scopedTenantId(data)).not.toBe(sampleData.currentTenant.id);
  });

  it("is the tenant the server named", () => {
    const ownerView = normalizeBootstrap({ me: owner, currentTenant: firmTenant });
    const memberView = normalizeBootstrap({ me: { ...sampleData.me, tenant_id: "tenant-firm" }, currentTenant: firmTenant });

    expect(tenantScopeMissing(ownerView)).toBe(false);
    expect(matterTenantSlug(ownerView)).toBe("firm");
    expect(scopedTenantId(ownerView)).toBe("tenant-firm");
    expect(scopedTenantSlug(memberView)).toBe("firm");
    // Tenant users are pinned by the server and send no tenant header.
    expect(matterTenantSlug(memberView)).toBeUndefined();
  });

  it("keeps the sample organization in the deliberate demo workspace", () => {
    expect(tenantScopeMissing(sampleData)).toBe(false);
    expect(scopedTenantSlug(sampleData)).toBe(sampleData.currentTenant.slug);
  });

  it("survives the copies the workspace makes of its data", () => {
    const data = normalizeBootstrap({ me: owner, currentTenant: null as never });
    const copied = { ...data, me: { ...data.me, role: "TENANT_ADMIN" as const } };

    expect(tenantScopeMissing(copied)).toBe(true);
    expect(scopedTenantSlug(copied)).toBeUndefined();
  });
});
