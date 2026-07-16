import { Elysia } from "elysia";

const PORT = Number(process.env.PORT ?? 3003);

const app = new Elysia()
  .get("/health", () => ({ status: "ok", service: "chatbot-builder" }))
  .post("/chat", ({ body }) => ({
    success: true,
    messages: [{ type: "text", text: "Chatbot builder — not yet implemented." }],
    escalated: false,
    received: body,
  }))
  .listen(PORT);

console.log(`Chatbot Builder listening on http://localhost:${PORT}`);
