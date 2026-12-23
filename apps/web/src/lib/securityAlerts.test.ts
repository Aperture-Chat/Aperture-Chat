import { expect, test } from "vitest";
import { flaggedIn } from "./securityAlerts";

test("a flagged message is named by the model it went to", () => {
  expect(flaggedIn({ surface: "chat", model_id: "gpt-4o" })).toBe("gpt-4o");
  expect(flaggedIn({ surface: "chat", model_id: "gpt-4o" }, (id) => (id === "gpt-4o" ? "Balanced" : undefined))).toBe("Balanced");
  expect(flaggedIn({ surface: "chat", model_id: "gone" }, (id) => (id === "gpt-4o" ? "Balanced" : undefined))).toBe("gone");
  expect(flaggedIn({ surface: "chat", model_id: "" })).toBe("unknown model");
});

test("words flagged in a chat folder's notes went to no model yet, and say where they are", () => {
  expect(flaggedIn({ surface: "folder", model_id: "" })).toBe("notes of a chat folder");
});
