import { expect, test } from "vitest";
import type { User } from "../lib/types";
import { neverSignedInSignal, passwordAdminsSignal } from "./auditSignals";

const person = (id: string, last_active: string, role: User["role"] = "USER"): User => ({
  id, email: `${id}@example.com`, display_name: id, role, group_ids: [], active: true, last_active, auth_method: "local",
});
const roleName = (role: string) => role;
const details = (item: ReturnType<typeof neverSignedInSignal>) =>
  item.sections!.flatMap((section) => section.items.map((entry) => entry.detail));

test("administrators on passwords show when they were last active, not how it is stored", () => {
  const stored = new Date(2025, 2, 4, 9, 30).toISOString();
  const card = passwordAdminsSignal([person("admin", stored, "TENANT_ADMIN"), person("owner", "Now", "PLATFORM_OWNER")], false);
  expect(details(card)).toEqual([
    "admin@example.com · last active: Mar 4, 2025",
    "owner@example.com · last active: Not recorded",
  ]);
});

test("every way the server marks an unused account counts as never signed in", () => {
  const card = neverSignedInSignal(
    [person("a", "Never"), person("b", "Pending"), person("c", "Provisioned"), person("d", "Provisioned via SCIM"),
     person("seen", new Date(2025, 2, 4).toISOString())],
    roleName,
  );
  expect(card.value).toBe("4");
  expect(details(card)[2]).toBe("c@example.com · USER · local · Not signed in yet");
});
