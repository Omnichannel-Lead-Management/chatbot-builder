import { describe, expect, test, beforeAll } from "bun:test";

// Isolated in-memory DB; NODE_ENV=test disables the lead/appointment clients + LLM.
process.env.NODE_ENV = "test";
process.env.DATABASE_PATH = ":memory:";
process.env.DEFAULT_BUSINESS_ID = "biz_demo_salon";

const { initDatabase } = await import("../db");
const { seedTemplates } = await import("./seed");
const { handleChat } = await import("./runtime");
const {
  getActiveFlowForBusiness,
  setChatbotEnabled,
  attachTemplate,
  validateFlowDefinition,
  listTemplates
} = await import("./flows");

beforeAll(async () => {
  await initDatabase();
  seedTemplates();
});

describe("seed", () => {
  test("stores 3 templates and activates salon for the demo business", () => {
    expect(listTemplates().length).toBe(3);
    expect(getActiveFlowForBusiness("biz_demo_salon", "service_inquiry")?.sector).toBe("salon");
  });
});

describe("handleChat multi-turn", () => {
  test("turn 1 returns the pricing intro + question", async () => {
    const res = await handleChat({
      message: "what are your prices?",
      messenger_id: "u_multi",
      platform: "telegram",
      platform_capabilities: { quick_replies: true, url_buttons: false, lists: false, max_quick_replies: 3 }
    });
    expect(res.success).toBe(true);
    expect(res.escalated).toBe(false);
    expect(res.messages.length).toBe(3);
  });

  test("turn 2 'premium' resumes and scores", async () => {
    const res = await handleChat({ message: "premium", messenger_id: "u_multi", platform: "telegram" });
    expect(res.escalated).toBe(false);
    expect(res.messages.some((m) => m.text.includes("Premium includes"))).toBe(true);
    expect(res.leadScore).toBe(20);
  });
});

describe("escalation keyword", () => {
  test("asking for a human escalates", async () => {
    const res = await handleChat({ message: "I want to talk to a human", messenger_id: "u_esc" });
    expect(res.escalated).toBe(true);
  });
});

describe("chatbot_enabled flag", () => {
  test("disabled business escalates instead of running the flow", async () => {
    setChatbotEnabled("biz_off", false);
    attachTemplate("biz_off", "salon");
    const res = await handleChat({ message: "prices?", messenger_id: "u_off", business_id: "biz_off" });
    expect(res.escalated).toBe(true);
    setChatbotEnabled("biz_off", true);
    const res2 = await handleChat({ message: "prices?", messenger_id: "u_off2", business_id: "biz_off" });
    expect(res2.escalated).toBe(false);
  });
});

describe("greeting handling", () => {
  test("a plain greeting is answered without launching the pricing flow", async () => {
    const res = await handleChat({ message: "hello", messenger_id: "u_greet", business_id: "biz_demo_salon" });
    expect(res.escalated).toBe(false);
    expect(res.messages.length).toBe(1);
    expect(res.messages[0]?.text.toLowerCase()).toContain("how can i help");
  });
  test("a greeting with a real question still runs normally", async () => {
    const res = await handleChat({ message: "hi, what are your prices?", messenger_id: "u_greet2", business_id: "biz_demo_salon" });
    expect(res.messages.some((m) => m.text.includes("packages"))).toBe(true); // flow, not a greeting
  });
});

describe("no configured flow", () => {
  test("a business with no flow/FAQ hands off to a human", async () => {
    const res = await handleChat({ message: "do you have any slots this weekend?", messenger_id: "u_none", business_id: "biz_empty" });
    expect(res.escalated).toBe(true);
  });
});

describe("attachTemplate", () => {
  test("clones a sector template into a new business", async () => {
    const flow = attachTemplate("biz_tutor", "tutor");
    expect(flow?.sector).toBe("tutor");
    const res = await handleChat({ message: "course fees?", messenger_id: "u_tutor", business_id: "biz_tutor" });
    expect(res.messages.some((m) => m.text.includes("BrightMinds"))).toBe(true);
  });
  test("unknown sector returns undefined", () => {
    expect(attachTemplate("biz_x", "nonsense")).toBeUndefined();
  });
});

describe("validateFlowDefinition", () => {
  test("accepts a well-formed flow", () => {
    expect(validateFlowDefinition({ nodes: [{ id: "a", type: "message", content: "hi" }] }).ok).toBe(true);
  });
  test("rejects empty / malformed flows", () => {
    expect(validateFlowDefinition({ nodes: [] }).ok).toBe(false);
    expect(validateFlowDefinition({}).ok).toBe(false);
    expect(validateFlowDefinition({ nodes: [{ type: "message" }] }).ok).toBe(false);
    expect(validateFlowDefinition({ nodes: [{ id: "a", type: "message" }, { id: "a", type: "message" }] }).ok).toBe(false);
  });
});
