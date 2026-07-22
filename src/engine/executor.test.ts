import { describe, expect, test } from "bun:test";
import { executeFlow, matchBranch } from "./executor";
import { interpolate } from "./interpolate";
import { salonFlow } from "../templates/salon";
import type { FlowDefinition, BranchNode, SessionState } from "../types";

const caps = { quick_replies: true, url_buttons: false, lists: false, max_quick_replies: 3 };

describe("salon flow multi-turn", () => {
  test("turn 1 walks to the package question and waits", async () => {
    const out = await executeFlow({
      flow: salonFlow,
      currentNodeId: null,
      state: { variables: {} },
      userMessage: "what are your prices?",
      capabilities: caps
    });
    expect(out.completed).toBe(false);
    expect(out.messages).toHaveLength(3);
    expect(out.messages[2]?.type).toBe("interactive");
    expect(out.nextNodeId).toBe("n4");
    expect(out.state.awaiting).toBe("package_choice");
  });

  test("turn 2 'premium' branches, scores, reaches booking handoff", async () => {
    const out = await executeFlow({
      flow: salonFlow,
      currentNodeId: "n4",
      state: { variables: {}, awaiting: "package_choice" },
      userMessage: "premium please"
    });
    expect(out.completed).toBe(true);
    expect(out.state.variables.package_choice).toBe("premium please");
    expect(out.messages.some((m) => m.text.includes("Premium includes"))).toBe(true);
    const scoreAction = out.actions.find((a) => a.type === "update_lead_score");
    expect(scoreAction).toBeDefined();
    if (scoreAction?.type === "update_lead_score") {
      expect(scoreAction.score_increment).toBe(20);
      expect(scoreAction.tags).toContain("premium_interest");
    }
    expect(out.actions.some((a) => a.type === "trigger_service")).toBe(true);
  });

  test("unrecognized reply takes the default branch", async () => {
    const out = await executeFlow({
      flow: salonFlow,
      currentNodeId: "n4",
      state: { variables: {}, awaiting: "package_choice" },
      userMessage: "not sure"
    });
    expect(out.completed).toBe(true);
    expect(out.messages.some((m) => m.text.includes("tell you about any package"))).toBe(true);
  });

  test("without quick-reply support, options fold into text", async () => {
    const out = await executeFlow({
      flow: salonFlow,
      currentNodeId: null,
      state: { variables: {} },
      userMessage: "prices",
      capabilities: { quick_replies: false, url_buttons: false, lists: false, max_quick_replies: null }
    });
    const q = out.messages[2];
    expect(q?.type).toBe("text");
    expect(q?.text).toContain("• Premium");
  });
});

describe("matchBranch", () => {
  const node: BranchNode = {
    id: "b",
    type: "branch",
    conditions: [
      { keyword: "premium", next: "hi" },
      { default: true, next: "lo" }
    ]
  };
  test("keyword match is case-insensitive", () => {
    expect(matchBranch(node, "I want PREMIUM")).toBe("hi");
  });
  test("falls back to default", () => {
    expect(matchBranch(node, "basic")).toBe("lo");
  });
});

describe("escalate node", () => {
  test("sets escalated and stops", async () => {
    const flow: FlowDefinition = {
      nodes: [
        { id: "s1", type: "message", content: "hi", next: "s2" },
        { id: "s2", type: "escalate", content: "connecting you to a human" }
      ]
    };
    const out = await executeFlow({ flow, currentNodeId: null, state: { variables: {} }, userMessage: "x" });
    expect(out.escalated).toBe(true);
    expect(out.completed).toBe(true);
    expect(out.messages.at(-1)?.text).toBe("connecting you to a human");
  });
});

describe("interpolate", () => {
  test("substitutes known vars and blanks unknown", () => {
    const flow: FlowDefinition = { nodes: [], variables: { name: "Elegant Salon" } };
    const state: SessionState = { variables: { subject: "Maths" } };
    expect(interpolate("Hi {{name}}, {{subject}} at {{missing}}!", flow, state)).toBe(
      "Hi Elegant Salon, Maths at !"
    );
  });
});
