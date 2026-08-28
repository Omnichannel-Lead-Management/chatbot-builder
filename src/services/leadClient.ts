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

async function send<T>(
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: unknown
): Promise<T | null> {
  if (disabled()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${LEAD_MANAGER_URL}${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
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
  lead?: { id: string; score: number; tags?: string[] };
}

export interface CreateLeadParams {
  business_id: string;
  messenger_id: string;
  platform: string;
  service_interest?: string;
  premium_interest?: boolean;
  tags?: string[];
  /** Lets Lead Manager apply its own +20 "appointment booked" scoring rule. */
  appointment_booked?: boolean;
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
    appointment_booked: params.appointment_booked,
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

/**
 * Add tags to an existing lead without dropping the ones already on it — Lead
 * Manager's PATCH replaces the whole array, so merge before writing. Used when
 * a booking is confirmed part-way through a conversation that has already
 * tagged the lead (e.g. premium_interest).
 */
export async function addTags(
  leadId: string,
  businessId: string,
  tags: string[],
  scoreIncrement = 0
): Promise<void> {
  const current = await send<LeadResponse>(
    "GET",
    `/api/leads/${leadId}?businessId=${encodeURIComponent(businessId)}`
  );
  if (!current?.lead) return;
  const merged = [...new Set([...(current.lead.tags ?? []), ...tags])];
  const score = Math.max(0, Math.min(100, current.lead.score + scoreIncrement));
  await send("PATCH", `/api/leads/${leadId}`, {
    business_id: businessId,
    tags: merged,
    score
  });
}
