/**
 * Business context for the LLM helpers.
 *
 * The owner's name / sector / description live on the gateway's business row
 * (Settings → Business profile). Feeding them into the FAQ matcher's prompt
 * lets it disambiguate questions using what the business actually does, instead
 * of matching on wording alone.
 *
 * Cached briefly and fetched best-effort: with no gateway reachable the helpers
 * simply get no extra context, exactly as before.
 */

const GATEWAY_URL = (process.env.GATEWAY_URL ?? "http://localhost:3000").replace(/\/$/, "");
const CACHE_TTL_MS = Number(process.env.BUSINESS_CONTEXT_CACHE_MS ?? 300_000);
const TIMEOUT_MS = 4000;

export interface BusinessContext {
  name: string;
  sector: string;
  description: string;
}

interface CacheEntry {
  context: BusinessContext | null;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

/**
 * The gateway requires a credential on `/api/` routes. Sibling services have no
 * user session, so they present the shared internal token instead.
 */
function internalAuthHeaders(): Record<string, string> {
  const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  return token ? { "X-Internal-Token": token } : {};
}


/** Exposed for tests and for invalidating after a profile save. */
export function clearBusinessContextCache(businessId?: string): void {
  if (businessId) cache.delete(businessId);
  else cache.clear();
}

export function primeBusinessContextCache(
  businessId: string,
  context: BusinessContext | null
): void {
  cache.set(businessId, { context, expiresAt: Date.now() + CACHE_TTL_MS });
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function getBusinessContext(businessId: string): Promise<BusinessContext | null> {
  const cached = cache.get(businessId);
  if (cached && cached.expiresAt > Date.now()) return cached.context;

  // Tests seed the cache rather than reaching out over the network.
  if (process.env.NODE_ENV === "test") return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let context: BusinessContext | null = null;

  try {
    const res = await fetch(`${GATEWAY_URL}/api/businesses/${encodeURIComponent(businessId)}`, {
      headers: internalAuthHeaders(),
      signal: controller.signal
    });
    if (res.ok) {
      const body = (await res.json()) as {
        business?: { name?: unknown; sector?: unknown; description?: unknown };
      };
      const name = text(body?.business?.name);
      const sector = text(body?.business?.sector);
      const description = text(body?.business?.description);
      if (name || sector || description) context = { name, sector, description };
    }
  } catch (err) {
    console.warn(
      `[business-context] could not load context for ${businessId}:`,
      err instanceof Error ? err.message : String(err)
    );
  } finally {
    clearTimeout(timer);
  }

  cache.set(businessId, { context, expiresAt: Date.now() + CACHE_TTL_MS });
  return context;
}

/** One-line prompt preamble, or "" when nothing is configured. */
export function describeBusiness(context: BusinessContext | null): string {
  if (!context) return "";

  const parts: string[] = [];
  if (context.name) parts.push(context.name);
  if (context.sector) parts.push(`a ${context.sector} business`);

  const heading = parts.length > 0 ? `The business is ${parts.join(", ")}.` : "";
  const detail = context.description ? ` About it: ${context.description}` : "";

  return `${heading}${detail}`.trim();
}
