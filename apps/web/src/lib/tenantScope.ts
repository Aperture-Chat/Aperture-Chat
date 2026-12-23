/**
 * The tenant a signed-in session works in, as the server named it.
 *
 * A platform owner in a deployment with more than one organization gets no
 * tenant from the bootstrap, and there is no tenant picker. `currentTenant`
 * then still holds a stand-in for branding, but it is not a real tenant and
 * must never be sent as one: tenant-scoped calls name nothing, and reads that
 * need a tenant are not made.
 */

import type { BootstrapData } from "./types";

type TenantScopeSource = Pick<BootstrapData, "currentTenant" | "noTenantInScope">;

/** True when the server named no tenant for this session. */
export function tenantScopeMissing(data: TenantScopeSource): boolean {
  return Boolean(data.noTenantInScope) || !data.currentTenant?.slug.trim();
}

/** The slug of the tenant the server named, or undefined when it named none. */
export function scopedTenantSlug(data: TenantScopeSource): string | undefined {
  return tenantScopeMissing(data) ? undefined : data.currentTenant.slug.trim();
}

/** The id of the tenant the server named, or undefined when it named none. */
export function scopedTenantId(data: TenantScopeSource): string | undefined {
  return tenantScopeMissing(data) ? undefined : data.currentTenant.id;
}

/** Shown where a reading needs one organization and none is in scope. */
export const NO_TENANT_IN_SCOPE_TITLE = "Multiple organizations configured";
export const NO_TENANT_IN_SCOPE_DETAIL =
  "This deployment has more than one organization, and each maintains its own usage budget, so no single workspace budget can be shown here.";
/** Drafts and client-matter numbers belong to one organization. */
export const NO_TENANT_FOR_DRAFTS =
  "This deployment has more than one organization, and saved drafts belong to a specific organization. Only drafts saved on this device are shown here.";
export const NO_TENANT_FOR_DRAFT_SAVE =
  "This deployment has more than one organization, and synced drafts belong to a specific organization, so this draft is saved on this device only";
export const NO_TENANT_FOR_MATTERS =
  "This deployment has more than one organization, and client-matter numbers belong to a specific organization, so they can't be saved from this view.";
export const NO_TENANT_FOR_SEARCH =
  "This deployment has more than one organization, and saved chats, drafts, and matters belong to individual organizations, so they aren't included in search here.";
