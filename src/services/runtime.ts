import type { ChatRequest, ChatResponse, EngineAction, SessionState } from "../types";
import { executeFlow } from "../engine/executor";
import { getSmartBranchResolver } from "../engine/smartRouter";
import { getActiveFlowForBusiness, getFlow, parseFlowJson, isChatbotEnabled, getConfig } from "./flows";
import { getActiveSession, createSession, updateSession, parseState } from "./sessions";
import { matchFaq } from "./faqs";
import * as leadClient from "./leadClient";
import { hintAppointment } from "./appointmentClient";

const DEFAULT_BUSINESS_ID = process.env.DEFAULT_BUSINESS_ID ?? "biz_demo_salon";
const ESCALATION_RE = /\b(human|agent|representative|real person|talk to (someone|a person)|speak to)\b/i;
const PREMIUM_RE = /\b(premium|vip|deluxe|gold|wedding)\b/i;
// Matches a message that is ONLY a greeting (so "hi, how much?" still flows normally).
const GREETING_RE =
  /^(hi+|hey+|hello+|helo+|yo+|howdy|greetings|good\s+(morning|afternoon|evening|day)|hi\s+there|hello\s+there|hey\s+there)[\s!.,]*$/i;

// LangGraph-backed branch routing (keyword → LLM → default). Singleton.
const branchResolver = getSmartBranchResolver();

/**
 * Hands the conversation to a human. The owner's configured escalation message
 * wins over the caller's default wording — the dashboard promises that whatever
 * they type here is what the customer sees.
 */
function humanHandoff(businessId: string, fallback: string): ChatResponse {
  const text = getConfig(businessId).escalation_message?.trim() || fallback;
  return { success: true, messages: [{ type: "text", text }], escalated: true };
}

function isGreeting(message: string): boolean {
  return GREETING_RE.test(message.trim());
}

/**
 * A friendly greeting that guides the customer. The owner's configured welcome
 * message wins; otherwise fall back to the business name carried in the active
 * flow's variables, then to a bare greeting.
 */
function greetingText(businessId: string): string {
  const configured = getConfig(businessId).welcome_message?.trim();
  if (configured) return configured;

  const flow = getActiveFlowForBusiness(businessId, "service_inquiry");
  let name = "";
  if (flow) {
    try {
      name = parseFlowJson(flow).variables?.business_name ?? "";
    } catch {
      /* ignore malformed flow */
    }
  }
  const hello = name ? `Hi there! 👋 Welcome to ${name}.` : "Hi there! 👋";
  return `${hello} How can I help you today? You can ask about our prices, opening hours, location, or the services we offer.`;
}

/**
 * Main chatbot entry point. Resolves the tenant + session, answers from FAQs or
 * runs the guided flow, applies best-effort lead/appointment side-effects,
 * persists the session, and returns the platform response contract.
 */
/**
 * Records an enquiry as a lead without starting a flow. Best-effort: lead-manager
 * being unreachable must never stop the customer getting their answer, and
 * lead-manager deduplicates per messenger so repeat questions do not pile up.
 */
async function captureEnquiry(
  businessId: string,
  messengerId: string,
  platform: string,
  message: string
): Promise<void> {
  try {
    await leadClient.createLead({
      business_id: businessId,
      messenger_id: messengerId,
      platform,
      service_interest: message.slice(0, 120),
      premium_interest: PREMIUM_RE.test(message)
    });
  } catch {
    // leadClient already logs; answering the customer matters more.
  }
}

export async function handleChat(req: ChatRequest): Promise<ChatResponse> {
  const businessId = req.business_id ?? DEFAULT_BUSINESS_ID;
  const platform = req.platform ?? "web";
  const messengerId = req.messenger_id;

  // Chatbot disabled → hand to a human; leads still work.
  if (!isChatbotEnabled(businessId)) {
    return humanHandoff(businessId, "Let me connect you with our team who can help you directly.");
  }

  // Explicit request for a human at any point.
  if (ESCALATION_RE.test(req.message)) {
    const existing = getActiveSession(businessId, messengerId);
    if (existing) updateSession(existing.id, { completed: true, escalated: true });
    return humanHandoff(businessId, "Sure — I'll connect you with a team member right away.");
  }

  // Resume an in-progress guided-flow session, or start a new interaction.
  let session = getActiveSession(businessId, messengerId);
  let flowRow = session ? getFlow(session.flow_id) : undefined;
  if (session && !flowRow) {
    updateSession(session.id, { completed: true });
    session = undefined;
  }

  let createdLeadNow = false;

  if (!session) {
    // A plain greeting → greet and guide, don't launch the pricing flow.
    if (isGreeting(req.message)) {
      return { success: true, messages: [{ type: "text", text: greetingText(businessId) }], escalated: false };
    }

    // No conversation in progress → try the owner's predefined FAQs (no-code path).
    const faq = await matchFaq(businessId, req.message);
    if (faq) {
      // Answering and capturing are not alternatives. This used to return
      // early, so every enquiry the FAQ could answer — including pricing and
      // package questions, which the LLM matcher catches readily — was
      // answered and captured as nothing.
      await captureEnquiry(businessId, messengerId, platform, req.message);
      return { success: true, messages: [{ type: "text", text: faq.answer }], escalated: false };
    }

    flowRow = getActiveFlowForBusiness(businessId, "service_inquiry");
    if (!flowRow) {
      // Same reasoning: a business with no flow configured would otherwise
      // drop every enquiry it received.
      await captureEnquiry(businessId, messengerId, platform, req.message);
      return humanHandoff(businessId, "Thanks for your message! Our team will get back to you shortly.");
    }

    const initialState: SessionState = { variables: {} };
    const created = await leadClient.createLead({
      business_id: businessId,
      messenger_id: messengerId,
      platform,
      service_interest: req.message.slice(0, 120),
      premium_interest: PREMIUM_RE.test(req.message)
    });
    if (created) {
      initialState.lead = { id: created.leadId, score: created.score };
      createdLeadNow = true;
    }

    session = createSession({
      flowId: flowRow.id,
      businessId,
      messengerId,
      platform,
      currentNodeId: null,
      state: initialState
    });
  }

  const flow = parseFlowJson(flowRow!);
  const state = parseState(session);

  const result = await executeFlow({
    flow,
    currentNodeId: session.current_node_id,
    state,
    userMessage: req.message,
    capabilities: req.platform_capabilities,
    resolveBranch: branchResolver
  });

  await applyActions(result.actions, { businessId, messengerId, platform, state: result.state });

  updateSession(session.id, {
    currentNodeId: result.completed || result.escalated ? null : result.nextNodeId,
    state: result.state,
    completed: result.completed || result.escalated,
    escalated: result.escalated
  });

  const didCreateLead = createdLeadNow || result.actions.some((a) => a.type === "create_lead");

  return {
    success: true,
    messages: result.messages,
    escalated: result.escalated,
    createLead: didCreateLead,
    leadScore: result.state.lead?.score
  };
}

interface ActionContext {
  businessId: string;
  messengerId: string;
  platform: string;
  state: SessionState;
}

async function applyActions(actions: EngineAction[], ctx: ActionContext): Promise<void> {
  const collectedTags = new Set<string>();

  for (const action of actions) {
    switch (action.type) {
      case "create_lead": {
        if (!ctx.state.lead?.id) {
          const created = await leadClient.createLead({
            business_id: ctx.businessId,
            messenger_id: ctx.messengerId,
            platform: ctx.platform,
            service_interest: action.service_interest,
            tags: action.tags
          });
          if (created) ctx.state.lead = { id: created.leadId, score: created.score };
        }
        action.tags?.forEach((t) => collectedTags.add(t));
        break;
      }
      case "update_lead_score": {
        const current = ctx.state.lead?.score ?? 0;
        const next = Math.max(0, Math.min(100, current + action.score_increment));
        ctx.state.lead = { ...(ctx.state.lead ?? {}), score: next };
        action.tags?.forEach((t) => collectedTags.add(t));
        if (ctx.state.lead.id) {
          const tags = collectedTags.size > 0 ? [...collectedTags] : undefined;
          const confirmed = await leadClient.updateLeadScore(ctx.state.lead.id, ctx.businessId, next, tags);
          if (confirmed !== null) ctx.state.lead.score = confirmed;
        }
        break;
      }
      case "set_tags": {
        action.tags.forEach((t) => collectedTags.add(t));
        if (ctx.state.lead?.id) {
          await leadClient.updateLeadScore(ctx.state.lead.id, ctx.businessId, ctx.state.lead.score ?? 0, [
            ...collectedTags
          ]);
        }
        break;
      }
      case "trigger_service": {
        if (action.service === "appointment") {
          void hintAppointment({
            business_id: ctx.businessId,
            messenger_id: ctx.messengerId,
            platform: ctx.platform
          });
        }
        break;
      }
    }
  }
}
