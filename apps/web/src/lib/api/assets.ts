import { pictureFormat } from "../pictureBytes";
import { PICTURE_DESCRIPTION_LIMIT, PICTURE_SUBJECT_LIMIT, pictureWords } from "../pictureSearch";
import { apiBase, apiRequest, authHeaders } from "./http";

/** A picture read for an export gives up after this long, so one picture
 * that never answers cannot hold a Word or PDF download back for ever. */
export const EXPORT_PICTURE_READ_TIMEOUT_MS = 20_000;

/** Where a draft picture's bytes are read from for an export. */
type PictureRoute =
  | { kind: "held" }
  | { kind: "direct"; url: string; signedIn: boolean }
  | { kind: "proxy"; url: string }
  | { kind: "none" };

function originOf(address: string): string | null {
  try {
    return new URL(address, window.location.href).origin;
  } catch {
    return null;
  }
}

/** The full address a picture's `src` names. A relative /api/ address
 * belongs to the API, which may sit on its own address (`apiBase`), just as
 * every API request does; any other relative address is the page's own.
 * An empty address or one inside the page (#...) names no picture. */
function pictureAddress(src: string): URL | null {
  if (!src || src.startsWith("#")) return null;
  const base = apiBase && src.startsWith("/api/") ? `${apiBase}${src}` : src;
  try {
    return new URL(base, window.location.href);
  } catch {
    return null;
  }
}

/** A picture already in the draft is used as it is; one on this site or the
 * API (or a blob: address in this page) is read directly with the person's
 * own session; only a picture on another site goes through the image proxy,
 * which refuses addresses that are not public. */
function pictureRoute(src: string): PictureRoute {
  if (/^data:image\//i.test(src)) return { kind: "held" };
  const url = pictureAddress(src);
  if (!url) return { kind: "none" };
  if (url.protocol === "blob:") return { kind: "direct", url: url.href, signedIn: false };
  if (url.protocol !== "http:" && url.protocol !== "https:") return { kind: "none" };
  const sameSite = url.origin === window.location.origin || url.origin === originOf(apiBase || "/");
  if (sameSite) return { kind: "direct", url: url.href, signedIn: true };
  return { kind: "proxy", url: `${apiBase}/api/assets/image-proxy?url=${encodeURIComponent(url.href)}` };
}

function blobAsDataUrl(blob: Blob): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

/** A draft picture's bytes as a data URL for Word and PDF export, or null
 * when it cannot be read. Export embedding needs readable bytes, and many
 * picture hosts (or their redirect hops) block direct browser reads. */
export async function fetchExportImageDataUrl(userId: string, src: string): Promise<string | null> {
  const route = pictureRoute(src.trim());
  if (route.kind === "held") return src.trim();
  if (route.kind === "none" || typeof fetch !== "function") return null;
  const signedIn = route.kind === "proxy" || route.signedIn;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), EXPORT_PICTURE_READ_TIMEOUT_MS);
  try {
    const headers = signedIn ? authHeaders(userId) : undefined;
    const response = await fetch(route.url, { headers, signal: controller.signal });
    const picture = response.ok ? await pictureBlob(await response.blob()) : null;
    return picture ? await blobAsDataUrl(picture) : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/** The answer as a picture. One labelled as a picture is used as it is; any
 * other (a file store's application/octet-stream) is judged by its bytes. */
async function pictureBlob(blob: Blob): Promise<Blob | null> {
  if (blob.type.startsWith("image/")) return blob;
  const format = pictureFormat(new Uint8Array(await blob.slice(0, 32).arrayBuffer()));
  return format ? new Blob([blob], { type: `image/${format}` }) : null;
}

export type LicensedPicture = {
  data_url: string;
  alt: string;
  credit: string;
  license: string;
  artist: string;
  source_url: string;
};

/** Freely licensed photos (Wikimedia Commons) as JPEG data URLs ready to
 * place in a draft; an empty list means nothing suitable was found.
 *
 * These words leave the deployment, so the caller says whether the person's
 * Web switch was on (and available) for this request; the server refuses the
 * search when it was not. Only what the caller passes is sent. */
export async function findLicensedPictures(
  userId: string,
  request: { query: string; subject?: string | null; limit?: number; webEnabled: boolean },
): Promise<LicensedPicture[]> {
  const response = await apiRequest<{ pictures: LicensedPicture[] }>(userId, "/api/assets/licensed-pictures", {
    method: "POST",
    body: {
      query: pictureWords(request.query, PICTURE_DESCRIPTION_LIMIT),
      subject: pictureWords(request.subject ?? "", PICTURE_SUBJECT_LIMIT) || null,
      limit: request.limit ?? 1,
      web_enabled: request.webEnabled,
    },
  });
  return response.pictures;
}
