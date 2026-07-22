import { describe, expect, test, beforeAll } from "bun:test";

process.env.NODE_ENV = "test"; // disables LLM → deterministic keyword matching
process.env.DATABASE_PATH = ":memory:";

const { initDatabase } = await import("../db");
const { createFaq, matchFaq, listFaqs, deleteFaq, updateFaq } = await import("./faqs");
const { handleChat } = await import("./runtime");
const { attachTemplate } = await import("./flows");

beforeAll(async () => {
  await initDatabase();
});

describe("FAQ service + matching", () => {
  test("owner adds a FAQ; it matches by keyword", async () => {
    createFaq({
      business_id: "bizF",
      question: "What are your opening hours?",
      answer: "9am-6pm Mon-Sat",
      keywords: ["hours", "open"]
    });
    const hit = await matchFaq("bizF", "hey what are your opening hours today?");
    expect(hit?.answer).toBe("9am-6pm Mon-Sat");
  });

  test("matches by significant words of the question (no keywords needed)", async () => {
    createFaq({ business_id: "bizF", question: "Do you offer home delivery?", answer: "Yes, within 5km." });
    const hit = await matchFaq("bizF", "do you offer home delivery to my area?");
    expect(hit?.answer).toBe("Yes, within 5km.");
  });

  test("no FAQ matches → null (bot falls back to flow/escalate)", async () => {
    expect(await matchFaq("bizF", "completely unrelated gibberish")).toBeNull();
  });

  test("disabled FAQ is not matched", async () => {
    const f = createFaq({ business_id: "bizG", question: "Where are you?", answer: "Colombo", keywords: ["where"] });
    updateFaq(f.id, { enabled: false });
    expect(await matchFaq("bizG", "where are you located")).toBeNull();
  });

  test("delete works", () => {
    const f = createFaq({ business_id: "bizD", question: "Q?", answer: "A" });
    expect(deleteFaq(f.id)).toBe(true);
    expect(listFaqs("bizD").length).toBe(0);
  });
});

describe("FAQ integrated into the chat runtime", () => {
  test("a matching message returns the owner's predefined answer, not the flow", async () => {
    attachTemplate("bizChatFaq", "salon"); // business also has a guided flow
    createFaq({ business_id: "bizChatFaq", question: "Where are you located?", answer: "123 Main St, Colombo 07.", keywords: ["located", "location", "address"] });
    const res = await handleChat({ message: "where are you guys located?", messenger_id: "faq_u1", business_id: "bizChatFaq", platform: "telegram" });
    expect(res.escalated).toBe(false);
    expect(res.messages[0]?.text).toBe("123 Main St, Colombo 07.");
    expect(res.messages.length).toBe(1); // FAQ answer, not the multi-message flow intro
  });

  test("a non-FAQ message still runs the guided flow", async () => {
    const res = await handleChat({ message: "what are your prices?", messenger_id: "faq_u2", business_id: "bizChatFaq", platform: "telegram" });
    expect(res.messages.some((m) => m.text.includes("packages"))).toBe(true);
  });
});
