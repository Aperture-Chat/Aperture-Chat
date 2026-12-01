import { PICTURE_DESCRIPTION_LIMIT, PICTURE_SUBJECT_LIMIT, pictureWords } from "../pictureSearch";
import { apiBase, apiRequest, authHeaders } from "./http";

/** Fetches a remote image through the API's authenticated proxy and returns a
 * data URL. Export embedding needs canvas-readable pixels, and many image
 * hosts (or their redirect hops) block direct browser CORS access. */
export async function fetchExportImageDataUrl(userId: string, src: string): Promise<string | null> {
  if (!src || src.startsWith("data:") || typeof fetch !== "function") return null;
  try {
    const response = await fetch(
      `${apiBase}/api/assets/image-proxy?url=${encodeURIComponent(src)}`,
      { headers: authHeaders(userId) },
    );
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.type.startsWith("image/")) return null;
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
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
