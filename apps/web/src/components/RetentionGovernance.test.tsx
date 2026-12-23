import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import type { RetentionTaggedThread, TenantRetentionPolicy } from "../lib/types";
import { RetentionGovernance, RetentionTagActions } from "./RetentionGovernance";
import { RetentionTagsView } from "./RetentionPanel";
import {
    createAdminRetentionHold,
    listAdminRetentionHolds,
    previewAdminRetentionPolicy,
    reviewAdminRetentionTags,
    scanAdminRetentionSources,
    updateAdminRetentionPolicy,
} from "../lib/api/admin";
vi.mock("../lib/api/admin", () => ({
    previewAdminRetentionPolicy: vi.fn(),
    updateAdminRetentionPolicy: vi.fn(),
    scanAdminRetentionSources: vi.fn(),
    reviewAdminRetentionTags: vi.fn(),
    createAdminRetentionHold: vi.fn(),
    listAdminRetentionHolds: vi.fn(),
    releaseAdminRetentionHold: vi.fn(),
}));
const policy: TenantRetentionPolicy = { tenant_id: "synthetic", enabled: false, automation_enabled: false, chat_retention_days: 0, grace_days: 0, retention_basis: "last_activity", action: "purge", notify_admins: false, mcp_tagging_enabled: false, attachment_tagging_enabled: false, subject_tagging_enabled: false, external_tags_enabled: false, rules: [], updated_at: "" };
beforeEach(() => { vi.clearAllMocks(); vi.mocked(updateAdminRetentionPolicy).mockResolvedValue(policy); vi.mocked(previewAdminRetentionPolicy).mockResolvedValue({ total: 12, eligible: 3, held: 2, kept: 4, preview_token: "reviewed", review_days: 7, automation_enabled: true }); });
test("default Forever stays inactive and changing the slider does not save or delete", () => {
    render(<RetentionGovernance actorUserId="synthetic" policy={policy} onSaved={vi.fn()}/>);
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "Forever");
    expect(screen.getByText("Automatic deletion off")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "7 years" }));
    expect(screen.getByRole("button", { name: "Save retention policy" })).toBeDisabled();
    expect(updateAdminRetentionPolicy).not.toHaveBeenCalled();
});
test("enabling requires a preview of the exact draft and passes the token to save", async () => {
    render(<RetentionGovernance actorUserId="synthetic" policy={policy} onSaved={vi.fn()}/>);
    fireEvent.click(screen.getByRole("button", { name: "7 years" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview effect" }));
    await screen.findByText("Effect on 12 saved chats");
    expect(previewAdminRetentionPolicy).toHaveBeenCalledWith("synthetic", expect.objectContaining({ chat_retention_days: 2555, automation_enabled: true, grace_days: 7 }));
    fireEvent.click(screen.getByRole("button", { name: "Save retention policy" }));
    await waitFor(() => expect(updateAdminRetentionPolicy).toHaveBeenCalledWith("synthetic", expect.objectContaining({ preview_token: "reviewed", enabled: true })));
});
test("changing a reviewed duration invalidates its preview and Forever can disable immediately", async () => {
    render(<RetentionGovernance actorUserId="synthetic" policy={policy} onSaved={vi.fn()}/>);
    fireEvent.click(screen.getByRole("button", { name: "5 years" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview effect" }));
    await screen.findByText("Effect on 12 saved chats");
    fireEvent.click(screen.getByRole("button", { name: "1 year" }));
    expect(screen.getByRole("button", { name: "Save retention policy" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Forever", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "Save Forever" }));
    await waitFor(() => expect(updateAdminRetentionPolicy).toHaveBeenCalledWith("synthetic", expect.objectContaining({ enabled: false, automation_enabled: false, chat_retention_days: 0 })));
});

const active = (days: number, extra: Partial<TenantRetentionPolicy> = {}): TenantRetentionPolicy => ({ ...policy, enabled: true, automation_enabled: true, chat_retention_days: days, grace_days: 7, ...extra });
const keepFor = () => screen.getByText(/^Keep chats for/).textContent;
test("the kept-for line names one year, and counts other lengths in days", () => {
    const view = render(<RetentionGovernance actorUserId="synthetic" policy={active(365)} onSaved={vi.fn()}/>);
    expect(keepFor()).toBe("Keep chats for 1 year");
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "1 year");
    view.rerender(<RetentionGovernance actorUserId="synthetic" policy={active(1825)} onSaved={vi.fn()}/>);
    expect(keepFor()).toBe("Keep chats for 5 years");
    view.rerender(<RetentionGovernance actorUserId="synthetic" policy={active(400)} onSaved={vi.fn()}/>);
    expect(keepFor()).toBe("Keep chats for 400 days");
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "400 days");
    view.rerender(<RetentionGovernance actorUserId="synthetic" policy={active(1)} onSaved={vi.fn()}/>);
    expect(keepFor()).toBe("Keep chats for 1 day");
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "1 day");
    view.rerender(<RetentionGovernance actorUserId="synthetic" policy={policy} onSaved={vi.fn()}/>);
    expect(keepFor()).toBe("Keep chats for Forever");
    fireEvent.click(screen.getByRole("checkbox", { name: "Apply time limits only to chats with a label rule" }));
    expect(keepFor()).toBe("Keep chats for each label’s schedule");
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "Only labeled chats");
});
test("a source's own rule counts one day as a day", () => {
    const source = { id: "northwind", kind: "client" as const, name: "Northwind", aliases: [] };
    const rule = (days: number) => ({ id: "source-northwind", tag_namespace: "client", tag_key: "northwind", retention_days: days, action: "purge" as const });
    const view = render(<RetentionGovernance actorUserId="synthetic" policy={active(365, { sources: [source], rules: [rule(1)] })} onSaved={vi.fn()}/>);
    const options = () => [...screen.getByRole("combobox", { name: "Retention for Northwind" }).querySelectorAll("option")].map(option => option.textContent);
    expect(options()).toContain("1 day");
    view.rerender(<RetentionGovernance actorUserId="synthetic" policy={active(365, { sources: [source], rules: [rule(400)] })} onSaved={vi.fn()}/>);
    expect(options()).toContain("400 days");
});
test("the preview counts one chat and one day in the singular", async () => {
    vi.mocked(previewAdminRetentionPolicy).mockResolvedValue({ total: 1, eligible: 0, held: 0, kept: 1, preview_token: "reviewed", review_days: 1, automation_enabled: true });
    render(<RetentionGovernance actorUserId="synthetic" policy={active(365)} onSaved={vi.fn()}/>);
    fireEvent.click(screen.getByRole("button", { name: "Preview effect" }));
    expect(await screen.findByText("Effect on 1 saved chat")).toBeInTheDocument();
    expect(screen.getByText(/review window of at least 1 day before automatic deletion/)).toBeInTheDocument();
});
test("the preview counts several chats and days in the plural, with the total grouped for the reader", async () => {
    vi.mocked(previewAdminRetentionPolicy).mockResolvedValue({ total: 1200, eligible: 0, held: 0, kept: 0, preview_token: "reviewed", review_days: 14, automation_enabled: true });
    render(<RetentionGovernance actorUserId="synthetic" policy={active(365)} onSaved={vi.fn()}/>);
    fireEvent.click(screen.getByRole("button", { name: "Preview effect" }));
    expect(await screen.findByText(`Effect on ${(1200).toLocaleString()} saved chats`)).toBeInTheDocument();
    expect(screen.getByText(/review window of at least 14 days before automatic deletion/)).toBeInTheDocument();
});
const row = (id: string): RetentionTaggedThread => ({ thread_id: id, title: `Chat ${id}`, tags: [{ namespace: "client", key: "northwind", value: "Northwind", source: "admin" } as RetentionTaggedThread["tags"][number]] });
const actions = (selected: string[]) => <RetentionTagActions actorUserId="synthetic" policy={null} selected={selected} rows={selected.map(row)} onRefresh={vi.fn()}/>;
const status = () => screen.getByRole("status");
test.each([
    [1, 1, "Reviewed 1 saved chat; 1 new suggestion. No chats were deleted."],
    [0, 0, "Reviewed 0 saved chats; 0 new suggestions. No chats were deleted."],
    [2, 2, "Reviewed 2 saved chats; 2 new suggestions. No chats were deleted."],
    [2, 1, "Reviewed 2 saved chats; 1 new suggestion. No chats were deleted."],
])("a scan of %i chats with %i suggestions reports each count with the right noun", async (scanned, suggestions, message) => {
    vi.mocked(scanAdminRetentionSources).mockResolvedValue({ scanned, suggestions, next_after: null });
    render(actions([]));
    fireEvent.click(screen.getByRole("button", { name: "Scan existing chats" }));
    await waitFor(() => expect(status()).toHaveTextContent(message));
});
test("scan progress counts one reviewed chat in the singular", async () => {
    let finish: (value: { scanned: number; suggestions: number; next_after: string | null }) => void = () => undefined;
    vi.mocked(scanAdminRetentionSources)
        .mockResolvedValueOnce({ scanned: 1, suggestions: 0, next_after: "next" })
        .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render(actions([]));
    fireEvent.click(screen.getByRole("button", { name: "Scan existing chats" }));
    await waitFor(() => expect(status()).toHaveTextContent("Reviewed 1 chat…"));
    finish({ scanned: 1, suggestions: 0, next_after: null });
    await waitFor(() => expect(status()).toHaveTextContent("Reviewed 2 saved chats; 0 new suggestions."));
});
test.each([
    [1, "Confirmed the label on 1 chat."],
    [2, "Confirmed the label on 2 chats."],
    [0, "Confirmed the label on 0 chats."],
])("confirming a label on %i chats says so with the right noun", async (reviewed, message) => {
    vi.mocked(reviewAdminRetentionTags).mockResolvedValue({ reviewed });
    render(actions(["t1"]));
    fireEvent.change(screen.getByRole("combobox", { name: "Retention label to apply" }), { target: { value: "client:northwind" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm label" }));
    await waitFor(() => expect(status()).toHaveTextContent(message));
});
test.each([
    [1, "Legal hold protects 1 selected chat."],
    [2, "Legal hold protects 2 selected chats."],
])("a hold on %i chats says so with the right noun", async (held, message) => {
    vi.mocked(createAdminRetentionHold).mockResolvedValue({ held });
    render(actions(["t1"]));
    fireEvent.change(screen.getByRole("textbox", { name: "Hold name" }), { target: { value: "Synthetic hold" } });
    fireEvent.click(screen.getByRole("button", { name: "Hold selected chats" }));
    await waitFor(() => expect(status()).toHaveTextContent(message));
});
test.each([
    [1, "1 active hold."],
    [0, "0 active holds."],
    [2, "2 active holds."],
])("loading %i holds counts them with the right noun", async (count, message) => {
    vi.mocked(listAdminRetentionHolds).mockResolvedValue(Array.from({ length: count }, (_, index) => ({ id: `hold-${index}`, name: `Hold ${index}`, reason: "", created_at: "" })));
    render(actions([]));
    fireEvent.click(screen.getByRole("button", { name: "Load active holds" }));
    await waitFor(() => expect(status()).toHaveTextContent(message));
});
test("the filtered chat count names the noun after the total", () => {
    const view = render(<RetentionTagsView tagged={[row("alpha")]} error={null} busy={false} onRefresh={vi.fn()}/>);
    const count = () => document.querySelector(".retention-tags-count")?.textContent;
    expect(count()).toBe("1 chat");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search chats and tags" }), { target: { value: "no such chat" } });
    expect(count()).toBe("0 of 1 chat");
    view.rerender(<RetentionTagsView tagged={[row("alpha"), row("beta")]} error={null} busy={false} onRefresh={vi.fn()}/>);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search chats and tags" }), { target: { value: "alpha" } });
    expect(count()).toBe("1 of 2 chats");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search chats and tags" }), { target: { value: "" } });
    expect(count()).toBe("2 chats");
});
