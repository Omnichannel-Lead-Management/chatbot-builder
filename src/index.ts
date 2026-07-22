import { Elysia } from "elysia";
import { initDatabase } from "./db";
import { seedTemplates } from "./services/seed";
import { chatRoutes } from "./routes/chat.routes";
import { flowRoutes } from "./routes/flows.routes";
import { faqRoutes } from "./routes/faqs.routes";
import { adminRoutes } from "./routes/admin.routes";
import { demoRoutes } from "./routes/demo.routes";
import { healthRoutes } from "./routes/health.routes";

const PORT = Number(process.env.PORT ?? 3003);

await initDatabase();
seedTemplates();

const app = new Elysia()
  .get("/", () => ({
    name: "chatbot-builder",
    version: "1.0.0",
    endpoints: {
      "POST /chat": "Routing entry point for service_inquiry intent",
      "GET /api/flows?businessId=": "List a business's flows",
      "POST /api/flows": "Create a flow (validated)",
      "GET|PATCH|DELETE /api/flows/:id": "Manage a flow",
      "GET /api/templates": "List sector templates",
      "POST /api/businesses/:id/attach-template": "Attach a sector template to a business",
      "GET|PATCH /api/businesses/:id/config": "Read / toggle chatbot_enabled",
      "GET|POST|PUT /api/businesses/:id/faqs": "No-code FAQ configuration",
      "PATCH|DELETE /api/faqs/:id": "Edit / delete an FAQ",
      "GET /admin?businessId=": "Built-in no-code FAQ editor page",
      "GET /demo?businessId=": "Web chat widget to talk to the bot",
      "GET /health": "Health check"
    }
  }))
  .use(healthRoutes)
  .use(adminRoutes)
  .use(demoRoutes)
  .use(chatRoutes)
  .use(flowRoutes)
  .use(faqRoutes)
  .onError(({ code, error, set }) => {
    if (code === "VALIDATION") {
      set.status = 400;
      return { success: false, error: error.message };
    }
    if (code === "NOT_FOUND") {
      set.status = 404;
      return { success: false, error: "Not found" };
    }
    set.status = 500;
    return { success: false, error: error instanceof Error ? error.message : "Internal server error" };
  })
  .listen(PORT);

console.log(`🤖 Chatbot Builder listening on http://localhost:${PORT}`);
console.log("   POST /chat | GET /api/flows | /api/.../faqs | GET /admin | GET /api/templates");

export default app;
export type App = typeof app;
