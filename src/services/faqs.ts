import { eq } from "drizzle-orm";
import { db } from "../db";
import { faqs, type Faq } from "../db/schema";
import { getChatModel } from "./llm";
import { describeBusiness, getBusinessContext } from "./businessContext";

/**
 * FAQ service — the no-code configuration surface (proposal requirement).
 * A business owner enters plain question → answer pairs; the bot matches an
 * incoming message to the closest predefined question (keyword first, then
 * an LLM semantic match) and returns the owner's exact answer. It never
 * generates answer text.
 */

// ---- CRUD (drives the no-code editor) ------------------------------------
export function listFaqs(businessId: string): Faq[] {
  return db.select().from(faqs).where(eq(faqs.business_id, businessId)).all();
}

export function getFaq(id: string): Faq | undefined {
  return db.select().from(faqs).where(eq(faqs.id, id)).get();
}

export function createFaq(p: {
  business_id: string;
  question: string;
  answer: string;
  keywords?: string[];
}): Faq {
  const now = Date.now();
  const id = `faq_${crypto.randomUUID()}`;
  db.insert(faqs)
    .values({
      id,
      business_id: p.business_id,
      question: p.question,
      answer: p.answer,
      keywords: p.keywords ? JSON.stringify(p.keywords) : null,
      enabled: true,
      created_at: now,
      updated_at: now
    })
    .run();
  return getFaq(id)!;
}

export function updateFaq(
  id: string,
  p: Partial<{ question: string; answer: string; keywords: string[]; enabled: boolean }>
): Faq | undefined {
  if (!getFaq(id)) return undefined;
  const patch: Record<string, unknown> = { updated_at: Date.now() };
  if (p.question !== undefined) patch.question = p.question;
  if (p.answer !== undefined) patch.answer = p.answer;
  if (p.keywords !== undefined) patch.keywords = JSON.stringify(p.keywords);
  if (p.enabled !== undefined) patch.enabled = p.enabled;
  db.update(faqs).set(patch).where(eq(faqs.id, id)).run();
  return getFaq(id);
}

export function deleteFaq(id: string): boolean {
  if (!getFaq(id)) return false;
  db.delete(faqs).where(eq(faqs.id, id)).run();
  return true;
}

export function replaceFaqs(
  businessId: string,
  items: Array<{ question: string; answer: string; keywords?: string[] }>
): Faq[] {
  db.delete(faqs).where(eq(faqs.business_id, businessId)).run();
  for (const it of items) createFaq({ business_id: businessId, ...it });
  return listFaqs(businessId);
}

// ---- matching: keyword first, then LLM semantic (never generates text) ----
function parseKeywords(f: Faq): string[] {
  if (!f.keywords) return [];
  try {
    const a = JSON.parse(f.keywords);
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}

function keywordMatch(items: Faq[], message: string): Faq | null {
  const lower = message.toLowerCase();
  for (const f of items) {
    if (parseKeywords(f).some((k) => lower.includes(k.toLowerCase()))) return f;
    const qWords = f.question.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
    if (qWords.length > 0 && qWords.every((w) => lower.includes(w))) return f;
  }
  return null;
}

async function llmMatch(items: Faq[], message: string, businessId: string): Promise<Faq | null> {
  const m = getChatModel();
  if (!m || items.length === 0) return null;
  const numbered = items.map((f, i) => `${i + 1}. ${f.question}`).join("\n");
  // The owner's profile description helps disambiguate similarly worded
  // questions; it is omitted entirely when they haven't written one.
  const context = describeBusiness(await getBusinessContext(businessId));
  const prompt =
    (context ? `${context}\n` : "") +
    `A customer asked: "${message}"\n` +
    `The business's predefined questions:\n${numbered}\n` +
    `Reply with ONLY the number of the question that best matches, or "NONE". Do not invent an answer.`;
  try {
    const res = await m.invoke(prompt);
    const text = (typeof res.content === "string" ? res.content : String(res.content)).trim();
    const n = parseInt(text.replace(/[^0-9]/g, ""), 10);
    if (!Number.isNaN(n) && n >= 1 && n <= items.length) return items[n - 1] ?? null;
  } catch (err) {
    console.warn("[faqs] LLM match failed:", err instanceof Error ? err.message : err);
  }
  return null;
}

/** Find the owner's predefined answer for a message, or null. Never generates text. */
export async function matchFaq(businessId: string, message: string): Promise<Faq | null> {
  const items = listFaqs(businessId).filter((f) => f.enabled);
  if (items.length === 0) return null;
  return keywordMatch(items, message) ?? (await llmMatch(items, message, businessId));
}
