import type { ReactNode } from "react";
import { knowledgeGroupIds } from "../lib/knowledgeGroups";
import type { BootstrapData, Group, User } from "../lib/types";
import type { ConfirmQuestion } from "./ConfirmDialog";

/* What each console says before it changes someone's account or a group. Every
 * question names what is lost and what is not. */

type Work = ConfirmQuestion["onConfirm"];

const count = (total: number, one: string, many: string) => `${total} ${total === 1 ? one : many}`;

export function deletePersonQuestion(person: User, onConfirm: Work, onDeactivate?: Work): ConfirmQuestion {
  return {
    kicker: "Permanent deletion",
    title: `Delete ${person.display_name}'s account?`,
    children: (
      <>
        <p>
          <strong>Erased:</strong> their chats, uploaded files, drafts (also the ones they shared), Review tables, and
          saved memory. This cannot be undone.
        </p>
        <p>
          <strong>Kept:</strong> the audit trail, and any prompts, skills, and knowledge bases they shared with others.
        </p>
        {onDeactivate && (
          <p>If they are only leaving or away, deactivate them instead. They cannot sign in, and nothing is erased.</p>
        )}
      </>
    ),
    confirmLabel: "Delete account",
    busyLabel: "Deleting...",
    alternative: onDeactivate && { label: "Deactivate instead", busyLabel: "Deactivating...", onSelect: onDeactivate },
    onConfirm,
  };
}

export function deactivatePeopleQuestion(people: User[], onConfirm: Work): ConfirmQuestion {
  const one = people.length === 1;
  return {
    title: one ? `Deactivate ${people[0].display_name}?` : `Deactivate ${people.length} people?`,
    children: (
      <>
        {!one && <p><strong>{people.map((person) => person.display_name).join(", ")}</strong></p>}
        <p>
          {one ? "They are" : "They are all"} signed out and cannot sign in until you activate{" "}
          {one ? "the account" : "their accounts"} again.
        </p>
        <p>Nothing is deleted. Their chats, files, and groups stay as they are.</p>
      </>
    ),
    confirmLabel: "Deactivate",
    busyLabel: "Deactivating...",
    destructive: false,
    onConfirm,
  };
}

type GroupShare = { label: string; names: string[] };

/** Everything these groups were given, by kind; a kind with nothing is left out. */
function sharedWith(data: BootstrapData, groupIds: ReadonlySet<string>): GroupShare[] {
  const given = (ids: string[]) => ids.some((id) => groupIds.has(id));
  const names = (items: { name: string }[]) => items.map((item) => item.name);
  return [
    { label: "Models", names: names(data.models.filter((item) => item.platform_enabled && given(item.group_ids))) },
    { label: "Knowledge bases", names: names(data.knowledgeBases.filter((item) => given(knowledgeGroupIds(item)))) },
    { label: "Prompts", names: names(data.promptTemplates.filter((item) => given(item.group_ids))) },
    { label: "Skills", names: names(data.skillFiles.filter((item) => given(item.group_ids))) },
    { label: "Connections", names: names(data.tools.filter((item) => given(item.allowed_group_ids))) },
  ].filter((share) => share.names.length > 0);
}

/** An item shared with these groups and nobody else. */
export function sharedOnlyWith(itemGroupIds: string[], groupIds: ReadonlySet<string>): boolean {
  return itemGroupIds.length > 0 && itemGroupIds.every((id) => groupIds.has(id));
}

function turnedOffWith(data: BootstrapData, groupIds: ReadonlySet<string>): string[] {
  return [
    ...data.promptTemplates.filter((item) => sharedOnlyWith(item.group_ids, groupIds)),
    ...data.skillFiles.filter((item) => sharedOnlyWith(item.group_ids, groupIds)),
    ...data.tools.filter((item) => sharedOnlyWith(item.allowed_group_ids, groupIds)),
  ].map((item) => item.name);
}

/** What stays on but reaches nobody: these do not open up without a group. */
function leftWithoutPeople(data: BootstrapData, groupIds: ReadonlySet<string>): string[] {
  return [
    ...data.models.filter((item) => item.platform_enabled && sharedOnlyWith(item.group_ids, groupIds)),
    ...data.knowledgeBases.filter((item) => sharedOnlyWith(knowledgeGroupIds(item), groupIds)),
  ].map((item) => item.name);
}

const NAMES_SHOWN = 4;

function nameList(names: string[]): string {
  const more = names.length - NAMES_SHOWN;
  return more > 0 ? `${names.slice(0, NAMES_SHOWN).join(", ")}, and ${more} more` : names.join(", ");
}

function SharedList({ shares, these }: { shares: ReturnType<typeof sharedWith>; these: string }) {
  if (shares.length === 0) return null;
  return (
    <>
      <p>Shared with {these}:</p>
      <ul>
        {shares.map((share) => <li key={share.label}>{share.label}: {nameList(share.names)}</li>)}
      </ul>
    </>
  );
}

function TurnedOffList({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  const one = names.length === 1;
  return (
    <p>
      Nobody else has {nameList(names)}. {one ? "It" : "These"} will be turned off until someone chooses who can use{" "}
      {one ? "it" : "them"}.
    </p>
  );
}

export function removeGroupsQuestion(data: BootstrapData, groups: Group[], onConfirm: Work): ConfirmQuestion {
  const one = groups.length === 1;
  const ids = new Set(groups.map((group) => group.id));
  const members = data.visibleUsers.filter(
    (user) => user.role !== "PLATFORM_OWNER" && user.group_ids.some((id) => ids.has(id)),
  ).length;
  const without = leftWithoutPeople(data, ids);
  const these = one ? "this group" : "these groups";
  return {
    kicker: "Permanent deletion",
    title: one ? `Remove ${groups[0].name}?` : `Remove ${groups.length} groups?`,
    children: (
      <>
        {!one && <p><strong>{groups.map((group) => group.name).join(", ")}</strong></p>}
        <p>{membersLose(members, these)}</p>
        <SharedList shares={sharedWith(data, ids)} these={these} />
        <TurnedOffList names={turnedOffWith(data, ids)} />
        {without.length > 0 && <p>People cannot use {nameList(without)} until you choose another group.</p>}
        <p>This cannot be undone.</p>
      </>
    ),
    confirmLabel: one ? "Remove group" : `Remove ${groups.length} groups`,
    busyLabel: "Removing...",
    onConfirm,
  };
}

function membersLose(members: number, these: string): ReactNode {
  if (members === 0) return <>Nobody is in {these}.</>;
  return (
    <>
      <strong>{count(members, "person", "people")}</strong> {members === 1 ? "is" : "are"} in {these} and will lose what
      is shared with it right away. Their accounts and chats stay.
    </>
  );
}

/** An owner account is never erased, only switched off. */
export function deactivateOwnerQuestion(owner: User, onConfirm: Work): ConfirmQuestion {
  return {
    ...deactivatePeopleQuestion([owner], onConfirm),
    children: (
      <>
        <p>
          They are signed out and lose platform access until another owner activates the account again. Owner accounts
          cannot be deleted.
        </p>
        <p>Nothing is deleted.</p>
      </>
    ),
  };
}

export function resetTwoStepQuestion(person: User, onConfirm: Work): ConfirmQuestion {
  return {
    title: `Reset two-step verification for ${person.display_name}?`,
    children: (
      <>
        <p>Do this when they have lost the phone or the app that gives them their code.</p>
        <p>
          They are signed out, and their old codes and recovery codes stop working. Next time they sign in without a
          code, and can set up a new phone. If this workspace requires two-step verification, they are asked to set it
          up right away.
        </p>
        <p>First make sure the request really comes from them, for example by calling them.</p>
      </>
    ),
    confirmLabel: "Reset",
    busyLabel: "Resetting...",
    destructive: false,
    onConfirm,
  };
}

export function signOutEverywhereQuestion(person: User, onConfirm: Work): ConfirmQuestion {
  return {
    title: `Sign ${person.display_name} out everywhere?`,
    children: (
      <>
        <p>They are signed out on every computer and phone, and can sign in again right away.</p>
        <p>Their account, chats, and files stay as they are. To keep them out, deactivate the account instead.</p>
      </>
    ),
    confirmLabel: "Sign out",
    busyLabel: "Signing out...",
    destructive: false,
    onConfirm,
  };
}

const everyoneIn = (workspace: string, includesYou: boolean) => (
  <strong>Everyone in {workspace}{includesYou ? ", including you," : ""} is signed out now.</strong>
);

export function requireTwoStepQuestion(workspace: string, includesYou: boolean, onConfirm: Work): ConfirmQuestion {
  return {
    title: "Require two-step verification?",
    children: (
      <>
        <p>{everyoneIn(workspace, includesYou)} Tell people first, so that nobody is caught by surprise.</p>
        <p>
          The next time someone signs in with a password, they are asked to set up an authenticator app on their phone.
          They cannot continue until they have. After that, every sign-in asks for a six-digit code from the app.
        </p>
        <p>People who sign in through your own identity provider only have to sign in again.</p>
      </>
    ),
    confirmLabel: "Require it",
    busyLabel: "Saving...",
    destructive: false,
    onConfirm,
  };
}

export function stopRequiringTwoStepQuestion(
  workspace: string,
  includesYou: boolean,
  onConfirm: Work,
): ConfirmQuestion {
  return {
    title: "Stop requiring two-step verification?",
    children: (
      <>
        <p>A password alone will be enough to sign in for anyone who has not set up an authenticator app.</p>
        <p>
          {everyoneIn(workspace, includesYou)} People who already use an app are still asked for a code, until they turn
          it off in their own account.
        </p>
      </>
    ),
    confirmLabel: "Stop requiring it",
    busyLabel: "Saving...",
    onConfirm,
  };
}
