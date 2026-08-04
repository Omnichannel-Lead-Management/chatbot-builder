import { describe, expect, test, beforeAll } from "bun:test";

// Isolated in-memory DB; NODE_ENV=test disables the lead/appointment clients + LLM.
process.env.NODE_ENV = "test";
process.env.DATABASE_PATH = ":memory:";
process.env.DEFAULT_BUSINESS_ID = "biz_demo_salon";

const { initDatabase } = await import("../db");
const { seedTemplates } = await import("./seed");
const { handleChat } = await import("./runtime");
const { getConfig, updateConfig, setChatbotEnabled, isChatbotEnabled } = await import("./flows");

beforeAll(async () => {
  await initDatabase();
  seedTemplates();
});

describe("business config persistence", () => {
  test("an unconfigured business reads as enabled with no custom copy", () => {
    const config = getConfig("biz_never_seen");
    expect(config.chatbot_enabled).toBe(true);
    expect(config.welcome_message).toBeNull();
    expect(config.escalation_message).toBeNull();
  });

  test("welcome and escalation copy round-trip", () => {
    updateConfig("biz_copy", {
      welcome_message: "Welcome to Bloom Salon!",
      escalation_message: "Hold tight — a stylist is on the way."
    });

    const config = getConfig("biz_copy");
    expect(config.welcome_message).toBe("Welcome to Bloom Salon!");
    expect(config.escalation_message).toBe("Hold tight — a stylist is on the way.");
    expect(config.chatbot_enabled).toBe(true);
    expect(config.updated_at).toBeGreaterThan(0);
  });

  test("a partial patch leaves the untouched fields alone", () => {
    updateConfig("biz_partial", { welcome_message: "Hi!", escalation_message: "Wait." });
    updateConfig("biz_partial", { chatbot_enabled: false });

    const config = getConfig("biz_partial");
    expect(config.chatbot_enabled).toBe(false);
    expect(config.welcome_message).toBe("Hi!");
    expect(config.escalation_message).toBe("Wait.");
  });

  test("blank copy clears the override rather than storing an empty reply", () => {
    updateConfig("biz_blank", { welcome_message: "Hi!" });
    updateConfig("biz_blank", { welcome_message: "   " });
    expect(getConfig("biz_blank").welcome_message).toBeNull();
  });

  test("setChatbotEnabled still works and is readable through isChatbotEnabled", () => {
    setChatbotEnabled("biz_toggle", false);
    expect(isChatbotEnabled("biz_toggle")).toBe(false);
    setChatbotEnabled("biz_toggle", true);
    expect(isChatbotEnabled("biz_toggle")).toBe(true);
  });
});

describe("configured copy reaches the customer", () => {
  test("a greeting uses the owner's welcome message", async () => {
    updateConfig("biz_demo_salon", { welcome_message: "Welcome to Bloom Salon! 💇" });

    const res = await handleChat({ message: "hi", messenger_id: "u_welcome", platform: "telegram" });

    expect(res.escalated).toBe(false);
    expect(res.messages[0]?.text).toBe("Welcome to Bloom Salon! 💇");
  });

  test("clearing the welcome message restores the built-in greeting", async () => {
    updateConfig("biz_demo_salon", { welcome_message: null });

    const res = await handleChat({ message: "hi", messenger_id: "u_welcome2", platform: "telegram" });

    expect(res.messages[0]?.text).toContain("How can I help you today?");
  });

  test("asking for a human uses the owner's escalation message", async () => {
    updateConfig("biz_demo_salon", { escalation_message: "A stylist will call you back shortly." });

    const res = await handleChat({
      message: "I want to talk to a human",
      messenger_id: "u_escalate",
      platform: "telegram"
    });

    expect(res.escalated).toBe(true);
    expect(res.messages[0]?.text).toBe("A stylist will call you back shortly.");
  });

  test("the escalation message also covers the chatbot-disabled handoff", async () => {
    updateConfig("biz_off", {
      chatbot_enabled: false,
      escalation_message: "We're taking messages by hand today."
    });

    const res = await handleChat({
      message: "are you open?",
      messenger_id: "u_off",
      platform: "telegram",
      business_id: "biz_off"
    });

    expect(res.escalated).toBe(true);
    expect(res.messages[0]?.text).toBe("We're taking messages by hand today.");
  });
});
