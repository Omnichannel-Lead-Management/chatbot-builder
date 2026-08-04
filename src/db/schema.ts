import { sqliteTable, integer, text, index } from "drizzle-orm/sqlite-core";

/**
 * Chatbot Flows (chatbot.db)
 * A flow is a graph of nodes stored as JSON. Templates (is_template=1) are sector
 * blueprints; a business gets its own copies when a template is attached.
 */
export const chatbotFlows = sqliteTable(
  "chatbot_flows",
  {
    id: text("id").primaryKey(),
    business_id: text("business_id").notNull(),
    name: text("name").notNull(),
    sector: text("sector").notNull(), // salon | tutor | photography
    is_active: integer("is_active", { mode: "boolean" }).notNull().default(true),
    is_template: integer("is_template", { mode: "boolean" }).notNull().default(false),
    flow_json: text("flow_json").notNull(), // full FlowDefinition as JSON
    trigger_intents: text("trigger_intents"), // JSON array
    created_at: integer("created_at").notNull(),
    updated_at: integer("updated_at").notNull(),
    created_by: text("created_by")
  },
  (table) => ({
    businessIdx: index("idx_flows_business").on(table.business_id, table.is_active)
  })
);

/**
 * Chatbot Sessions
 * Tracks where a given messenger is inside a flow so multi-turn conversations
 * can resume on the next message.
 */
export const chatbotSessions = sqliteTable(
  "chatbot_sessions",
  {
    id: text("id").primaryKey(),
    flow_id: text("flow_id").notNull(),
    business_id: text("business_id").notNull(),
    messenger_id: text("messenger_id").notNull(),
    platform: text("platform"),
    current_node_id: text("current_node_id"),
    session_state: text("session_state"), // JSON: variables + collected replies + lead
    started_at: integer("started_at").notNull(),
    last_active_at: integer("last_active_at").notNull(),
    completed: integer("completed", { mode: "boolean" }).notNull().default(false),
    escalated_to_human: integer("escalated_to_human", { mode: "boolean" }).notNull().default(false)
  },
  (table) => ({
    activeIdx: index("idx_sessions_active").on(table.business_id, table.messenger_id, table.completed)
  })
);

/**
 * Per-business chatbot config. `chatbot_enabled=0` means the bot is off and the
 * gateway should use the human path.
 */
export const businessConfig = sqliteTable("business_config", {
  business_id: text("business_id").primaryKey(),
  chatbot_enabled: integer("chatbot_enabled", { mode: "boolean" }).notNull().default(true),
  // Owner-authored copy. Null (not "") means "never configured" — the runtime
  // then falls back to its built-in wording rather than sending an empty reply.
  welcome_message: text("welcome_message"),
  escalation_message: text("escalation_message"),
  updated_at: integer("updated_at").notNull()
});

/**
 * FAQs — the no-code configuration surface. A business owner enters plain
 * question → answer pairs; the bot matches an incoming message to the closest
 * one and returns the owner's exact answer.
 */
export const faqs = sqliteTable(
  "faqs",
  {
    id: text("id").primaryKey(),
    business_id: text("business_id").notNull(),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    keywords: text("keywords"), // optional JSON array of trigger words
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    created_at: integer("created_at").notNull(),
    updated_at: integer("updated_at").notNull()
  },
  (table) => ({
    businessIdx: index("idx_faqs_business").on(table.business_id, table.enabled)
  })
);

export type ChatbotFlow = typeof chatbotFlows.$inferSelect;
export type NewChatbotFlow = typeof chatbotFlows.$inferInsert;
export type ChatbotSession = typeof chatbotSessions.$inferSelect;
export type NewChatbotSession = typeof chatbotSessions.$inferInsert;
export type BusinessConfig = typeof businessConfig.$inferSelect;
export type Faq = typeof faqs.$inferSelect;
export type NewFaq = typeof faqs.$inferInsert;
