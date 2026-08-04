import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { sql } from "drizzle-orm";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import * as schema from "./schema";

const dbPath = process.env.DATABASE_PATH || "./data/chatbot.db";

// Ensure the parent directory exists (skipped for the in-memory test DB).
if (dbPath !== ":memory:") {
  mkdirSync(dirname(dbPath), { recursive: true });
}

const sqlite = new Database(dbPath, { create: true });
sqlite.exec("PRAGMA foreign_keys = ON");
sqlite.exec("PRAGMA journal_mode = WAL");

export const db = drizzle(sqlite, { schema });

/** Idempotent table + index creation. Runs on every startup. */
export async function initDatabase(): Promise<void> {
  console.log("🔧 Initializing chatbot database...");

  db.run(sql`
    CREATE TABLE IF NOT EXISTS chatbot_flows (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      name TEXT NOT NULL,
      sector TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_template INTEGER NOT NULL DEFAULT 0,
      flow_json TEXT NOT NULL,
      trigger_intents TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      created_by TEXT
    )
  `);

  db.run(sql`
    CREATE TABLE IF NOT EXISTS chatbot_sessions (
      id TEXT PRIMARY KEY,
      flow_id TEXT NOT NULL,
      business_id TEXT NOT NULL,
      messenger_id TEXT NOT NULL,
      platform TEXT,
      current_node_id TEXT,
      session_state TEXT,
      started_at INTEGER NOT NULL,
      last_active_at INTEGER NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      escalated_to_human INTEGER NOT NULL DEFAULT 0
    )
  `);

  db.run(sql`
    CREATE TABLE IF NOT EXISTS business_config (
      business_id TEXT PRIMARY KEY,
      chatbot_enabled INTEGER NOT NULL DEFAULT 1,
      welcome_message TEXT,
      escalation_message TEXT,
      updated_at INTEGER NOT NULL
    )
  `);

  // Bring pre-existing databases up to the current shape. SQLite has no
  // ADD COLUMN IF NOT EXISTS, so check the current columns first.
  const configColumns = new Set(
    (sqlite.query("PRAGMA table_info(business_config)").all() as { name: string }[]).map(
      (column) => column.name
    )
  );
  for (const [name, type] of [
    ["welcome_message", "TEXT"],
    ["escalation_message", "TEXT"]
  ]) {
    if (!configColumns.has(name)) {
      sqlite.exec(`ALTER TABLE business_config ADD COLUMN ${name} ${type}`);
    }
  }

  db.run(sql`
    CREATE TABLE IF NOT EXISTS faqs (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      keywords TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);

  db.run(sql`CREATE INDEX IF NOT EXISTS idx_flows_business ON chatbot_flows(business_id, is_active)`);
  db.run(sql`CREATE INDEX IF NOT EXISTS idx_sessions_active ON chatbot_sessions(business_id, messenger_id, completed)`);
  db.run(sql`CREATE INDEX IF NOT EXISTS idx_faqs_business ON faqs(business_id, enabled)`);

  console.log("✅ Chatbot database initialized");
}

export { schema };
