/**
 * Best-effort client for the Lead Manager service.
 * The chatbot is optional: if Lead Manager is down/stubbed the customer must
 * still get their reply, so every call is timeout-guarded and returns null on
 * failure instead of throwing.
 */
const LEAD_MANAGER_URL = process.env.LEAD_MANAGER_URL ?? "http://localhost:3002";
const TIMEOUT_MS = 4000;

function disabled(): boolean {
  return process.env.NODE_ENV === "test" || process.env.LEAD_INTEGRATION_ENABLED === "false";
}

async function send<T>(method: "POST" | "PATCH", path: string, body: unknown): Promise<T | null> {
  if (disabled()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${LEAD_MANAGER_URL}${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch (err) {
    console.warn(`[leadClient] ${method} ${path} failed:`, err instanceof Error ? err.message : String(err));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface LeadResponse {
  success: boolean;
  lead?: { id: string; score: number };
}

export interface CreateLeadParams {
  business_id: string;
  messenger_id: string;
  platform: string;
  service_interest?: string;
  premium_interest?: boolean;
  tags?: string[];
}

export async function createLead(
  params: CreateLeadParams
): Promise<{ leadId: string; score: number } | null> {
  const data = await send<LeadResponse>("POST", "/api/leads", {
    business_id: params.business_id,
    messenger_id: params.messenger_id,
    platform: params.platform,
    source: "chatbot",
    service_interest: params.service_interest,
    premium_interest: params.premium_interest,
    tags: params.tags,
    autoAssign: true
  });
  if (data?.lead) return { leadId: data.lead.id, score: data.lead.score };
  return null;
}

export async function updateLeadScore(
  leadId: string,
  businessId: string,
  score: number,
  tags?: string[]
): Promise<number | null> {
  const data = await send<LeadResponse>("PATCH", `/api/leads/${leadId}`, {
    business_id: businessId,
    score,
    tags
  });
  return data?.lead?.score ?? null;
}
