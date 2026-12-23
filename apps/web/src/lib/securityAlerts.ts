import type { SecurityAlert } from "./types";

/** Where a flagged text was written: the model a message went to, or the
 * notes of a chat folder, which are checked when they are saved. */
export function flaggedIn(alert: Pick<SecurityAlert, "surface" | "model_id">, modelName: (id: string) => string | undefined = (id) => id): string {
  if (alert.surface === "folder") return "notes of a chat folder";
  return modelName(alert.model_id) || alert.model_id || "unknown model";
}
