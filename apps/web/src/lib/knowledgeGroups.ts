import type { Group, KnowledgeBase } from "./types";

/** Every group a knowledge base is shared with. */
export function knowledgeGroupIds(base: KnowledgeBase): string[] {
  return base.acl_group_ids ?? (base.owner_group_id ? [base.owner_group_id] : []);
}

/** Who can open a base, in words. For reading only: a group's own name may hold a comma. */
export function knowledgeAudience(groupNames: string[], ownerName: string | undefined): string {
  if (groupNames.length > 0) return `Groups: ${groupNames.join(", ")}`;
  return ownerName ? `Only ${ownerName}` : "Only creator";
}

/** The base after `removed` groups are gone; the base itself when it had none of them. */
export function withoutKnowledgeGroups(
  base: KnowledgeBase,
  removed: ReadonlySet<string>,
  groups: Pick<Group, "id" | "name">[],
): KnowledgeBase {
  const before = knowledgeGroupIds(base);
  const left = before.filter((id) => !removed.has(id));
  if (left.length === before.length) return base;
  const names = left.map((id) => groups.find((group) => group.id === id)?.name ?? id);
  return { ...base, acl_group_ids: left, owner_group_id: left[0] ?? "", acl: knowledgeAudience(names, undefined) };
}
