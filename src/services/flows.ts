import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { chatbotFlows, businessConfig, type ChatbotFlow, type BusinessConfig } from "../db/schema";
import type { FlowDefinition } from "../types";
import { getTemplateBySector, SECTOR_TEMPLATES } from "../templates";

// ---- validation ----------------------------------------------------------
export function validateFlowDefinition(flow: unknown): { ok: boolean; error?: string } {
  if (!flow || typeof flow !== "object") return { ok: false, error: "flow must be an object" };
  const f = flow as Partial<FlowDefinition>;
  if (!Array.isArray(f.nodes) || f.nodes.length === 0) {
    return { ok: false, error: "flow.nodes must be a non-empty array" };
  }
  const ids = new Set<string>();
  for (const node of f.nodes) {
    if (!node || typeof node !== "object" || typeof (node as { id?: unknown }).id !== "string") {
      return { ok: false, error: "every node needs a string id" };
    }
    const n = node as { id: string; type?: unknown };
    if (ids.has(n.id)) return { ok: false, error: `duplicate node id: ${n.id}` };
    ids.add(n.id);
    if (typeof n.type !== "string") {
      return { ok: false, error: `node ${n.id} needs a type` };
    }
  }
  return { ok: true };
}

// ---- parsing helpers -----------------------------------------------------
export function parseFlowJson(row: ChatbotFlow): FlowDefinition {
  return JSON.parse(row.flow_json) as FlowDefinition;
}

function parseIntents(row: ChatbotFlow): string[] {
  if (!row.trigger_intents) return [];
  try {
    const arr = JSON.parse(row.trigger_intents);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function toFlowDto(row: ChatbotFlow) {
  const { flow_json: _f, trigger_intents: _t, ...rest } = row;
  return { ...rest, flow: parseFlowJson(row), trigger_intents: parseIntents(row) };
}

// ---- CRUD ----------------------------------------------------------------
export interface CreateFlowInput {
  business_id: string;
  name: string;
  sector: string;
  flow: FlowDefinition;
  trigger_intents?: string[];
  is_active?: boolean;
  is_template?: boolean;
  created_by?: string;
  id?: string;
}

export function createFlow(input: CreateFlowInput): ChatbotFlow {
  const now = Date.now();
  const id = input.id ?? `flow_${crypto.randomUUID()}`;
  db.insert(chatbotFlows)
    .values({
      id,
      business_id: input.business_id,
      name: input.name,
      sector: input.sector,
      is_active: input.is_active ?? true,
      is_template: input.is_template ?? false,
      flow_json: JSON.stringify(input.flow),
      trigger_intents: JSON.stringify(input.trigger_intents ?? input.flow.trigger_intents ?? []),
      created_at: now,
      updated_at: now,
      created_by: input.created_by ?? null
    })
    .onConflictDoNothing()
    .run();
  return getFlow(id)!;
}

export function getFlow(id: string): ChatbotFlow | undefined {
  return db.select().from(chatbotFlows).where(eq(chatbotFlows.id, id)).get();
}

export function listFlows(businessId: string): ChatbotFlow[] {
  return db
    .select()
    .from(chatbotFlows)
    .where(and(eq(chatbotFlows.business_id, businessId), eq(chatbotFlows.is_template, false)))
    .all();
}

export function listTemplates(): ChatbotFlow[] {
  return db.select().from(chatbotFlows).where(eq(chatbotFlows.is_template, true)).all();
}

export interface UpdateFlowInput {
  name?: string;
  sector?: string;
  flow?: FlowDefinition;
  trigger_intents?: string[];
  is_active?: boolean;
}

export function updateFlow(id: string, input: UpdateFlowInput): ChatbotFlow | undefined {
  const existing = getFlow(id);
  if (!existing) return undefined;
  const patch: Record<string, unknown> = { updated_at: Date.now() };
  if (input.name !== undefined) patch.name = input.name;
  if (input.sector !== undefined) patch.sector = input.sector;
  if (input.flow !== undefined) patch.flow_json = JSON.stringify(input.flow);
  if (input.trigger_intents !== undefined) patch.trigger_intents = JSON.stringify(input.trigger_intents);
  if (input.is_active !== undefined) patch.is_active = input.is_active;
  db.update(chatbotFlows).set(patch).where(eq(chatbotFlows.id, id)).run();
  return getFlow(id);
}

export function deleteFlow(id: string): boolean {
  const existing = getFlow(id);
  if (!existing) return false;
  db.delete(chatbotFlows).where(eq(chatbotFlows.id, id)).run();
  return true;
}

/**
 * Pick the flow to run for an inbound message. Prefers an active, non-template
 * flow whose trigger_intents include the routing intent; otherwise the first
 * active flow for the business.
 */
export function getActiveFlowForBusiness(businessId: string, intent?: string): ChatbotFlow | undefined {
  const active = db
    .select()
    .from(chatbotFlows)
    .where(
      and(
        eq(chatbotFlows.business_id, businessId),
        eq(chatbotFlows.is_active, true),
        eq(chatbotFlows.is_template, false)
      )
    )
    .all();
  if (active.length === 0) return undefined;
  if (intent) {
    const matched = active.find((f) => parseIntents(f).includes(intent));
    if (matched) return matched;
  }
  return active[0];
}

/** Clone a sector template into a business (onboarding / attach). */
export function attachTemplate(businessId: string, sector: string, createdBy?: string): ChatbotFlow | undefined {
  const template = getTemplateBySector(sector);
  if (!template) return undefined;
  return createFlow({
    business_id: businessId,
    name: template.flow.name ?? `${sector} flow`,
    sector,
    flow: template.flow,
    trigger_intents: template.flow.trigger_intents,
    is_active: true,
    is_template: false,
    created_by: createdBy
  });
}

// ---- per-business config -------------------------------------------------
/**
 * This table is the single source of truth for `chatbot_enabled`. The gateway
 * keeps a column of the same name on its own `businesses` row for display, and
 * writes through to here on every change — see gateway businesses.routes.ts.
 */
export function getConfig(businessId: string): BusinessConfig {
  const existing = db
    .select()
    .from(businessConfig)
    .where(eq(businessConfig.business_id, businessId))
    .get();
  if (existing) return existing;
  return {
    business_id: businessId,
    chatbot_enabled: true,
    welcome_message: null,
    escalation_message: null,
    updated_at: 0
  };
}

export function isChatbotEnabled(businessId: string): boolean {
  return getConfig(businessId).chatbot_enabled;
}

export interface ConfigPatch {
  chatbot_enabled?: boolean;
  welcome_message?: string | null;
  escalation_message?: string | null;
}

/** Empty/whitespace copy clears the override so the runtime default returns. */
function normalizeCopy(value: string | null | undefined, current: string | null): string | null {
  if (value === undefined) return current;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function updateConfig(businessId: string, patch: ConfigPatch): BusinessConfig {
  const current = getConfig(businessId);
  const now = Date.now();

  const next = {
    business_id: businessId,
    chatbot_enabled: patch.chatbot_enabled ?? current.chatbot_enabled,
    welcome_message: normalizeCopy(patch.welcome_message, current.welcome_message),
    escalation_message: normalizeCopy(patch.escalation_message, current.escalation_message),
    updated_at: now
  };

  db.insert(businessConfig)
    .values(next)
    .onConflictDoUpdate({
      target: businessConfig.business_id,
      set: {
        chatbot_enabled: next.chatbot_enabled,
        welcome_message: next.welcome_message,
        escalation_message: next.escalation_message,
        updated_at: now
      }
    })
    .run();

  return getConfig(businessId);
}

export function setChatbotEnabled(businessId: string, enabled: boolean): BusinessConfig {
  return updateConfig(businessId, { chatbot_enabled: enabled });
}

export { SECTOR_TEMPLATES };
