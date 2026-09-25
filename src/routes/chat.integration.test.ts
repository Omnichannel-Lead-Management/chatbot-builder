import { beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";

process.env.NODE_ENV = "test";
process.env.DATABASE_PATH = ":memory:";
process.env.DEFAULT_BUSINESS_ID = "biz_demo_salon";
process.env.LEAD_INTEGRATION_ENABLED = "false";
process.env.APPOINTMENT_INTEGRATION_ENABLED = "false";

const { initDatabase } = await import("../db");
const { seedTemplates } = await import("../services/seed");
const { chatRoutes } = await import("./chat.routes");
const { healthRoutes } = await import("./health.routes");

let app: Elysia;

beforeAll(async () => {
  await initDatabase();
  seedTemplates();
  app = new Elysia().use(healthRoutes).use(chatRoutes);
});

describe("chatbot HTTP integration", () => {
  test("GET /health", async () => {
    const res = await app.handle(new Request("http://localhost/health"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
  });

  test("POST /chat returns template messages for pricing", async () => {
    const res = await app.handle(
      new Request("http://localhost/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: "what are your prices?",
          messenger_id: "integration_user_1",
          platform: "telegram",
          business_id: "biz_demo_salon"
        })
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(Array.isArray(body.messages)).toBe(true);
    expect(body.messages.length).toBeGreaterThan(0);
    expect(body.escalated).toBe(false);
  });

  test("POST /chat rejects empty message", async () => {
    const res = await app.handle(
      new Request("http://localhost/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: "",
          messenger_id: "integration_user_2"
        })
      })
    );
    expect([400, 422]).toContain(res.status);
  });
});
