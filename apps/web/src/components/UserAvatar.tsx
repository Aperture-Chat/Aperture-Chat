import { useEffect, useState, type CSSProperties } from "react";
import type { User } from "../lib/types";

type AvatarUser = Pick<User, "display_name" | "avatar_url">;

export function UserAvatar({
  user,
  className = "avatar",
}: {
  user: AvatarUser;
  className?: string;
}) {
  const avatarUrl = user.avatar_url?.trim() ?? "";
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  if (avatarUrl && !imageFailed) {
    return (
      <span className={`${className} avatar-image`} aria-hidden="true">
        <img src={avatarUrl} alt="" onError={() => setImageFailed(true)} />
      </span>
    );
  }

  // The iris behind the initials is turned per person, so two people with the
  // same initials still look different.
  const iris = { "--avatar-turn": `${avatarTurn(user.display_name)}deg` } as CSSProperties;
  return (
    <span className={`${className} avatar-initials`} style={iris} aria-hidden="true">
      {userInitials(user.display_name)}
    </span>
  );
}

/** The iris has five blades, so it looks the same again every 72 degrees. */
const IRIS_REPEAT_DEGREES = 72;

/** How far, in whole degrees, a person's iris is turned: steady for a name
 * however it is spaced or capitalised, and spread across people. */
export function avatarTurn(name: string): number {
  const key = name.trim().split(/\s+/).join(" ").toLowerCase();
  let hash = 2166136261;
  for (let at = 0; at < key.length; at += 1) {
    hash = Math.imul(hash ^ key.charCodeAt(at), 16777619);
  }
  return (hash >>> 0) % IRIS_REPEAT_DEGREES;
}

export function userInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}
