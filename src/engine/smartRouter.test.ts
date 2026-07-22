import { describe, expect, test } from "bun:test";

// Force the deterministic path (LLM disabled) so the graph runs offline.
process.env.NODE_ENV = "test";

const { getSmartBranchResolver } = await import("./smartRouter");
import type { BranchNode } from "../types";

const resolve = getSmartBranchResolver();
const node: BranchNode = {
  id: "b",
  type: "branch",
  conditions: [
    { keyword: "premium", next: "n5" },
    { default: true, next: "n8" }
  ]
};
const noDefault: BranchNode = {
  id: "b2",
  type: "branch",
  conditions: [{ keyword: "premium", next: "n5" }]
};

describe("LangGraph smart branch resolver (no LLM)", () => {
  test("keyword wins", async () => {
    expect(await resolve(node, "I want premium", { sector: "salon" })).toBe("n5");
  });
  test("falls back to default", async () => {
    expect(await resolve(node, "hmm not sure", {})).toBe("n8");
  });
  test("null when nothing matches and no default", async () => {
    expect(await resolve(noDefault, "nope", {})).toBeNull();
  });
});
