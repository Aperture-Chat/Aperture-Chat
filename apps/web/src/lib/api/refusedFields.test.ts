import { expect, test } from "vitest";
import { readApiError } from "./http";
import { refusedFields } from "./refusedFields";

const field = (name: string, type: string, msg: string, ctx?: Record<string, unknown>) => ({
  type,
  loc: ["body", name],
  msg,
  input: "x",
  ctx,
});

test("a refused field is named in words, never shown as code", async () => {
  const detail = [field("display_name", "string_too_long", "String should have at most 120 characters", { max_length: 120 })];
  const response = new Response(JSON.stringify({ detail }), { status: 422 });
  expect(await readApiError(response)).toBe("Display name can have at most 120 characters.");
});

test("an empty or missing field is asked for", () => {
  expect(refusedFields([field("name", "string_too_short", "String should have at least 1 character", { min_length: 1 })])).toBe("Name is required.");
  expect(refusedFields([field("name", "missing", "Field required")])).toBe("Name is required.");
  expect(refusedFields([field("password", "string_too_short", "String should have at least 12 characters", { min_length: 12 })])).toBe(
    "Password needs at least 12 characters.",
  );
});

test("the server's own sentence is kept as it wrote it", () => {
  expect(refusedFields([field("cron_expression", "value_error", "Value error, Choose a valid schedule.")])).toBe("Choose a valid schedule.");
  expect(refusedFields([field("limit", "less_than_equal", "Input should be less than or equal to 100")])).toBe(
    "Limit: Input should be less than or equal to 100.",
  );
});

test("each refused field is said once, and a list position is not a name", () => {
  expect(
    refusedFields([
      field("name", "missing", "Field required"),
      field("name", "missing", "Field required"),
      { type: "missing", loc: ["body", "members", 0], msg: "Field required" },
    ]),
  ).toBe("Name is required. Members is required.");
  expect(refusedFields([{ type: "missing", loc: ["body", "members", 0, "email"], msg: "Field required" }])).toBe("Email is required.");
});

test("a refusal that names no field, or no limit, still reads as a sentence", () => {
  const whole = (type: string, ctx?: Record<string, unknown>) => refusedFields([{ type, loc: ["body"], msg: "Refused", ctx }]);
  expect(whole("missing")).toBe("This is required.");
  expect(whole("string_too_short")).toBe("This is required.");
  expect(whole("string_too_short", { min_length: 0 })).toBe("This is required.");
  expect(whole("string_too_short", { min_length: 8 })).toBe("This needs at least 8 characters.");
  expect(whole("string_too_long", { max_length: 8 })).toBe("This can have at most 8 characters.");
  expect(whole("string_too_long")).toBe("This is too long.");
  expect(whole("enum")).toBe("Refused.");
});

test("anything else is left to the caller", () => {
  expect(refusedFields([])).toBeNull();
  expect(refusedFields("no")).toBeNull();
  expect(refusedFields([{ msg: 4 }])).toBeNull();
});
