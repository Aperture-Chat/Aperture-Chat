import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { BootstrapData, User } from "../lib/types";
import { AdminConsole, type AdminConsoleApi } from "./AdminConsole";

const jamie: User = {
  id: "user-request-jamie",
  tenant_id: "tenant-example",
  email: "jamie@example.com",
  display_name: "Jamie Rivera",
  role: "USER",
  group_ids: [],
  active: false,
  last_active: "Never",
  auth_method: "sso",
  access_request_status: "pending",
  access_requested_at: "2026-08-13T12:00:00Z",
};

function renderApproval(overrides: Partial<AdminConsoleApi> = {}, change: (data: BootstrapData) => void = () => {}) {
  const initial = structuredClone(sampleData) as BootstrapData;
  initial.users.push(jamie);
  initial.visibleUsers.push(jamie);
  change(initial);
  const adminApi: AdminConsoleApi = {
    approveAccessRequest: vi.fn(async (_actor, _user, role) => ({
      ...jamie, role, active: true, group_ids: ["group-default-users"], access_request_status: "approved" as const,
    })),
    resetUserPassword: vi.fn(async () => undefined),
    ...overrides,
  };
  function Harness() {
    const [data, setData] = useState(initial);
    return <AdminConsole data={data} onDataChange={setData} adminApi={adminApi} />;
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  return adminApi;
}

test("approving someone goes straight to their temporary password and says why", async () => {
  const adminApi = renderApproval({}, (data) => { data.ssoConfigs = []; });
  const step = await screen.findByRole("dialog", { name: "Set a password for Jamie Rivera" });
  expect(step).toHaveTextContent(/cannot sign in until you give them a password/);
  expect(step).toHaveTextContent(/No email has been sent/);
  expect(within(step).getByRole("switch", { name: /temporary/i })).toHaveAttribute("aria-checked", "true");

  fireEvent.change(within(step).getByLabelText("New password"), { target: { value: "temporary-password-123" } });
  fireEvent.click(within(step).getByRole("button", { name: "Set password" }));
  fireEvent.click(await within(step).findByRole("button", { name: "Done" }));
  expect(adminApi.resetUserPassword).toHaveBeenCalledOnce();
  // The reminder is finished with once they can sign in.
  expect(screen.queryByRole("region", { name: "New account sign-in setup" })).not.toBeInTheDocument();
});

test("closing that step without a password leaves the reminder in view", async () => {
  renderApproval();
  const step = await screen.findByRole("dialog", { name: "Set a password for Jamie Rivera" });
  fireEvent.click(within(step).getByRole("button", { name: "Close password dialog" }));
  expect(screen.getByRole("region", { name: "New account sign-in setup" })).toHaveTextContent(/No email has been sent/);
});

test("where the organization has its own sign-in, the step says when to skip it", async () => {
  renderApproval({}, (data) => { data.ssoConfigs = [{ ...data.ssoConfigs[0], name: "Firm sign-in", status: "ready" }]; });
  expect(await screen.findByRole("dialog", { name: "Set a password for Jamie Rivera" })).toHaveTextContent(/Firm sign-in/);
});

test("approving someone whose password this administrator may not set opens nothing", async () => {
  renderApproval({ resetUserPassword: undefined });
  await waitFor(() => expect(screen.getByRole("region", { name: "New account sign-in setup" })).toBeInTheDocument());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

const approvedWith = (temporary_password_needed: boolean): AdminConsoleApi => ({
  approveAccessRequest: vi.fn(async (_actor, _user, role) => ({
    ...jamie, role, active: true, access_request_status: "approved" as const, temporary_password_needed,
  })),
});

test("someone who can already sign in through the organization is not asked to have a password", async () => {
  renderApproval(approvedWith(false));
  expect(await screen.findByRole("region", { name: "New account sign-in setup" })).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("the server's word that a password is needed is not softened by a sign-in this person cannot use", async () => {
  renderApproval(approvedWith(true), (data) => {
    data.ssoConfigs = [{ ...data.ssoConfigs[0], name: "Firm sign-in", status: "ready" }];
  });
  const step = await screen.findByRole("dialog", { name: "Set a password for Jamie Rivera" });
  expect(step).toHaveTextContent(/cannot sign in until you give them a password/);
  expect(step).not.toHaveTextContent(/Firm sign-in/);
});
