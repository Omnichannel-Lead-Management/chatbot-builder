import { and, desc, eq } from "drizzle-orm";
import { db } from "../db";
import { chatbotSessions, type ChatbotSession } from "../db/schema";
import type { SessionState } from "../types";

const EMPTY_STATE: SessionState = { variables: {} };

export function parseState(session: ChatbotSession | undefined): SessionState {
  if (!session?.session_state) return { variables: {} };
  try {
    const parsed = JSON.parse(session.session_state) as SessionState;
    // Copy EVERY field — variables, awaiting, AND lead (dropping lead loses score across turns).
    return { variables: parsed.variables ?? {}, awaiting: parsed.awaiting, lead: parsed.lead };
  } catch {
    return { variables: {} };
  }
}

/** The current in-progress (non-completed) session for a messenger, if any. */
export function getActiveSession(
  businessId: string,
  messengerId: string
): ChatbotSession | undefined {
  return db
    .select()
    .from(chatbotSessions)
    .where(
      and(
        eq(chatbotSessions.business_id, businessId),
        eq(chatbotSessions.messenger_id, messengerId),
        eq(chatbotSessions.completed, false)
      )
    )
    .orderBy(desc(chatbotSessions.last_active_at))
    .get();
}

export function createSession(params: {
  flowId: string;
  businessId: string;
  messengerId: string;
  platform?: string;
  currentNodeId: string | null;
  state?: SessionState;
}): ChatbotSession {
  const now = Date.now();
  const id = `sess_${crypto.randomUUID()}`;
  db.insert(chatbotSessions)
    .values({
      id,
      flow_id: params.flowId,
      business_id: params.businessId,
      messenger_id: params.messengerId,
      platform: params.platform ?? null,
      current_node_id: params.currentNodeId,
      session_state: JSON.stringify(params.state ?? EMPTY_STATE),
      started_at: now,
      last_active_at: now,
      completed: false,
      escalated_to_human: false
    })
    .run();
  return db.select().from(chatbotSessions).where(eq(chatbotSessions.id, id)).get()!;
}

export function updateSession(
  id: string,
  patch: {
    currentNodeId?: string | null;
    state?: SessionState;
    completed?: boolean;
    escalated?: boolean;
  }
): void {
  const set: Record<string, unknown> = { last_active_at: Date.now() };
  if (patch.currentNodeId !== undefined) set.current_node_id = patch.currentNodeId;
  if (patch.state !== undefined) set.session_state = JSON.stringify(patch.state);
  if (patch.completed !== undefined) set.completed = patch.completed;
  if (patch.escalated !== undefined) set.escalated_to_human = patch.escalated;
  db.update(chatbotSessions).set(set).where(eq(chatbotSessions.id, id)).run();
}
