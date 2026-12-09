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
export const NO_TENANT_IN_SCOPE_TITLE = "No single organization to show";
export const NO_TENANT_IN_SCOPE_DETAIL =
  "This service has more than one organization, and each keeps its own budget. There is no single one to show here.";
/** Drafts and client-matter numbers belong to one organization. */
export const NO_TENANT_FOR_DRAFTS =
  "This service has more than one organization, and saved drafts belong to one of them. Showing drafts stored on this device only.";
export const NO_TENANT_FOR_DRAFT_SAVE =
  "This service has more than one organization, and saved drafts belong to one of them. This draft is kept on this device only";
export const NO_TENANT_FOR_MATTERS =
  "This service has more than one organization, and client-matter numbers belong to one of them, so numbers cannot be saved here.";
export const NO_TENANT_FOR_SEARCH =
  "This service has more than one organization, and saved chats, drafts, and matters belong to one of them, so they are not searched here.";
