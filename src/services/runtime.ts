import type {
  AgentMessage,
  ChatRequest,
  ChatResponse,
  EngineAction,
  FlowDefinition,
  QuestionNode,
  QuickReply,
  SessionState
} from "../types";
import { executeFlow, renderQuestion } from "../engine/executor";
import { getSmartBranchResolver } from "../engine/smartRouter";
import { getActiveFlowForBusiness, getFlow, parseFlowJson, isChatbotEnabled, getConfig } from "./flows";
import { getActiveSession, createSession, updateSession, parseState } from "./sessions";
import { matchFaq } from "./faqs";
import * as leadClient from "./leadClient";
import * as appointmentClient from "./appointmentClient";
import { parseBooking, parseBookingWithContext, toUtcIso } from "./bookingParser";

const DEFAULT_BUSINESS_ID = process.env.DEFAULT_BUSINESS_ID ?? "biz_demo_salon";
const ESCALATION_RE = /\b(human|agent|representative|real person|talk to (someone|a person)|speak to)\b/i;
const PREMIUM_RE = /\b(premium|vip|deluxe|gold|wedding)\b/i;
// Matches a message that is ONLY a greeting (so "hi, how much?" still flows normally).
const GREETING_RE =
  /^(hi+|hey+|hello+|helo+|yo+|howdy|greetings|good\s+(morning|afternoon|evening|day)|hi\s+there|hello\s+there|hey\s+there)[\s!.,]*$/i;

// An explicit request to abandon whatever flow is in progress.
const CANCEL_RE = /^(cancel|stop|start over|start again|restart|reset|never\s?mind|forget it)[\s!.,]*$/i;

/**
 * Positive evidence that the customer actually wants something we can help
 * with. Starting the sales flow requires a hit here: without it an
 * unrecognised message would create a junk lead and open with a price list.
 */
const INTENT_RE =
  /\b(how much|price|prices|pricing|cost|costs|charge|charges|rate|rates|fee|fees|package|packages|deal|deals|offer|offers|discount|quote|book|booking|reserve|reservation|appointment|slot|slots|available|availability|schedule|service|services|menu|interested|premium|basic|standard|vip|deluxe|gold|wedding|haircut|hair|colou?r|colouring|coloring|style|styling|treatment|salon|tutor|tuition|class|classes|course|courses|lesson|lessons|subject|subjects|photo|photos|photography|shoot|shoots|portrait|event|events)\b/i;

// A message shaped like a question, rather than an answer to one.
const QUESTION_RE =
  /(\?|^\s*(what|where|when|why|who|which|how|do|does|did|can|could|is|are|was|were|will|would|should|have|has|any)\b)/i;

// Someone asking to BOOK. `appoin?t?ment` tolerates the common misspellings
// ("appoinment", "appointmen") that a keyword FAQ match would otherwise miss.
const BOOKING_RE = /\b(book|booking|reserve|reservation|appoin?t?ment|schedule)\b/i;

// A concrete day or time in the message. Used to tell "do I need an
// appointment?" (a policy question — answer it from the FAQs) apart from
// "book an appointment for Thursday" (a request — capture it and hand over).
const TIME_HINT_RE =
  /\b(\d{1,2}[:.]\d{2}|\d{1,2}\s*(am|pm)|today|tonight|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend|next\s+week)\b/i;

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
 * True when the customer is asking to book, rather than asking *about* booking.
 * "Do I need an appointment?" is a policy question the FAQs answer; "book me in
 * for Thursday" is a request. A concrete day/time settles the ambiguous cases.
 */
function isBookingRequest(message: string): boolean {
  if (!BOOKING_RE.test(message)) return false;
  return !QUESTION_RE.test(message.trim()) || TIME_HINT_RE.test(message);
}

// A reply that declines the booking offer, so we don't call the Appointment
// service for someone who just said no.
const NO_RE = /^\s*(no|nope|nah|not now|no thanks|no thank you|maybe later)\b/i;

// The questions across the sector templates whose answer means "book me in".
const BOOKING_QUESTIONS = new Set(["booking_choice", "trial_choice", "availability_choice"]);

// Must match the Appointment service's slot grid (SLOT_DURATION_MS, 30 minutes)
// and its own default (APPOINTMENT_DEFAULT_MINUTES, 30). Booking a longer block
// than the grid overlaps the following slot and makes it look taken.
// APPOINTMENT_DEFAULT_MINUTES is the name the rest of the stack uses; the older
// APPOINTMENT_DURATION_MINUTES is still honoured so existing .env files work.
const APPOINTMENT_MINUTES =
  Number(
    process.env.APPOINTMENT_DURATION_MINUTES ?? process.env.APPOINTMENT_DEFAULT_MINUTES ?? 30
  ) || 30;

/**
 * Try to book from the customer's own words.
 *
 * Fast path: if we can read a date and time deterministically, book through the
 * Appointment REST API — no language model on either side, so it still works
 * when Gemini is rate-limited. Otherwise fall back to the Appointment service's
 * chat endpoint, which does the LLM parse and asks for whatever is missing.
 * Returns null only when the service is unreachable or disabled.
 */
async function attemptBooking(opts: {
  businessId: string;
  messengerId: string;
  platform: string;
  /** The customer's newest message. Its date/time always wins. */
  text: string;
  /** Earlier turns of the same booking, used only to fill in what `text` omits. */
  priorText?: string;
}): Promise<{ messages: AgentMessage[]; escalated: boolean; confirmed: boolean } | null> {
  const parsed = opts.priorText
    ? parseBookingWithContext(opts.text, opts.priorText)
    : parseBooking(opts.text);
  if (parsed) {
    const startIso = toUtcIso(parsed.date, parsed.time);
    if (startIso && new Date(startIso).getTime() > Date.now()) {
      const endIso = new Date(
        new Date(startIso).getTime() + APPOINTMENT_MINUTES * 60 * 1000
      ).toISOString();

      const outcome = await appointmentClient.createAppointment({
        business_id: opts.businessId,
        customer_name: "Customer",
        service: "Appointment",
        start_iso: startIso,
        end_iso: endIso,
        notes: `Booked via ${opts.platform} (${opts.messengerId})`
      });

      if (outcome.status === "created") {
        return {
          messages: [
            {
              type: "text",
              text: `Booked — ${parsed.date} at ${parsed.time}. See you then!`
            }
          ],
          escalated: false,
          confirmed: true
        };
      }
      if (outcome.status === "conflict") {
        return {
          messages: [
            {
              type: "text",
              text: `Sorry, ${parsed.time} on ${parsed.date} is already taken. Could you pick another time?`
            }
          ],
          escalated: false,
          confirmed: false
        };
      }
      if (outcome.status === "closed") {
        return {
          messages: [
            { type: "text", text: outcome.message ?? "We're closed then — could you pick another time?" }
          ],
          escalated: false,
          confirmed: false
        };
      }
      // status === "error" → fall through to the chat endpoint below.
    }
  }

  // The LLM path, unlike the parser above, benefits from the whole thread —
  // it has to work out for itself which details are still outstanding.
  const viaChat = await appointmentClient.bookViaChat({
    business_id: opts.businessId,
    messenger_id: opts.messengerId,
    platform: opts.platform,
    message: opts.priorText ? `${opts.priorText} ${opts.text}`.trim() : opts.text
  });
  if (!viaChat) return null;
  return {
    messages: toAgentMessages(viaChat.messages),
    escalated: viaChat.escalated,
    confirmed: viaChat.confirmed
  };
}

/** Convert the Appointment service's messages into our own message shape. */
function toAgentMessages(
  raw: Array<{ text?: string; quick_replies?: QuickReply[] }>
): AgentMessage[] {
  return raw
    .filter((m): m is { text: string; quick_replies?: QuickReply[] } => Boolean(m.text))
    .map((m) =>
      m.quick_replies && m.quick_replies.length > 0
        ? { type: "interactive", text: m.text, quick_replies: m.quick_replies }
        : { type: "text", text: m.text }
    );
}

/**
 * Record a confirmed booking against the lead this conversation already
 * created. Lead Manager applies its own +20 "appointment booked" rule when a
 * lead is created with that signal; for a lead that already exists we mirror
 * the same increment here and merge the tag in.
 */
async function markLeadBooked(businessId: string, state: SessionState): Promise<void> {
  const leadId = state.lead?.id;
  if (!leadId) return;
  await leadClient.addTags(leadId, businessId, ["appointment_booked"], 20);
}

/** Acknowledgement for a booking request, quoting the business's hours. */
function bookingAckText(businessId: string): string {
  const flow = getActiveFlowForBusiness(businessId, "service_inquiry");
  let hours = "";
  if (flow) {
    try {
      hours = parseFlowJson(flow).variables?.business_hours ?? "";
    } catch {
      /* ignore malformed flow */
    }
  }
  const when = hours ? ` We're open ${hours}.` : "";
  return `Happy to help you book — I'll pass your request to our team so they can confirm the time.${when}`;
}

/**
 * Reply when a message matches no FAQ and carries no recognisable intent.
 * Deliberately does NOT start the flow or create a lead — an unreadable
 * message is not a sales enquiry.
 */
function clarifyText(): string {
  return (
    "Sorry, I didn't quite catch that. You can ask about our prices, opening hours, " +
    "location, or the services we offer — or say \"agent\" to talk to a person."
  );
}

/** The question node this session is currently waiting on, if any. */
function awaitingQuestion(flow: FlowDefinition, state: SessionState): QuestionNode | undefined {
  if (!state.awaiting) return undefined;
  return flow.nodes.find(
    (n): n is QuestionNode => n.type === "question" && (n.store_as ?? n.id) === state.awaiting
  );
}

/**
 * True when the message is a plausible answer to the step we are waiting on —
 * a quick-reply label or a branch keyword. Answers always beat an FAQ
 * interrupt, so "yes, I'd like to book" is treated as a reply to the booking
 * question rather than as a question about bookings.
 */
function answersCurrentStep(
  flow: FlowDefinition,
  currentNodeId: string | null,
  state: SessionState,
  message: string
): boolean {
  const lower = message.toLowerCase();
  const question = awaitingQuestion(flow, state);
  const matchesQuickReply = question?.quick_replies?.some(
    (r) =>
      lower.includes(r.label.toLowerCase()) ||
      (r.value ? lower.includes(r.value.toLowerCase()) : false)
  );
  if (matchesQuickReply) return true;

  const node = currentNodeId ? flow.nodes.find((n) => n.id === currentNodeId) : undefined;
  if (node?.type === "branch") {
    return node.conditions.some((c) => "keyword" in c && lower.includes(c.keyword.toLowerCase()));
  }
  return false;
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

  // Explicit "cancel" / "start over" abandons the guided flow cleanly.
  if (CANCEL_RE.test(req.message.trim())) {
    const existing = getActiveSession(businessId, messengerId);
    if (existing) updateSession(existing.id, { completed: true });
    return {
      success: true,
      messages: [
        {
          type: "text",
          text: existing
            ? "No problem — I've stopped that. What would you like to do instead?"
            : greetingText(businessId)
        }
      ],
      escalated: false
    };
  }

  // Resume an in-progress guided-flow session, or start a new interaction.
  let session = getActiveSession(businessId, messengerId);
  let flowRow = session ? getFlow(session.flow_id) : undefined;
  if (session && !flowRow) {
    updateSession(session.id, { completed: true });
    session = undefined;
  }

  let createdLeadNow = false;

  // A booking already under way: add this message to what the customer has
  // already told us and let the Appointment service try again.
  if (session) {
    const active = parseState(session);
    if (active.booking) {
      const collected = `${active.booking.collected} ${req.message}`.trim();
      const booked = await attemptBooking({
        businessId,
        messengerId,
        platform,
        text: req.message,
        priorText: active.booking.collected
      });

      if (!booked) {
        updateSession(session.id, { completed: true, escalated: true });
        return humanHandoff(businessId, bookingAckText(businessId));
      }

      if (booked.confirmed) {
        await markLeadBooked(businessId, active);
        updateSession(session.id, {
          state: { ...active, booking: undefined },
          currentNodeId: null,
          completed: true
        });
      } else {
        updateSession(session.id, { state: { ...active, booking: { collected } } });
      }

      return {
        success: true,
        messages: booked.messages,
        escalated: booked.escalated
      };
    }
  }

  if (!session) {
    // A plain greeting → greet and guide, don't launch the pricing flow.
    if (isGreeting(req.message)) {
      return { success: true, messages: [{ type: "text", text: greetingText(businessId) }], escalated: false };
    }

    // An outright booking request. Hand it to the Appointment service, which
    // parses the date/time, checks availability and creates the real row.
    // Checked before the FAQs so "book me in for Thursday" isn't answered with
    // the "do I need an appointment?" policy blurb.
    if (isBookingRequest(req.message)) {
      const booked = await attemptBooking({
        businessId,
        messengerId,
        platform,
        text: req.message
      });

      const created = await leadClient.createLead({
        business_id: businessId,
        messenger_id: messengerId,
        platform,
        service_interest: req.message.slice(0, 120),
        premium_interest: PREMIUM_RE.test(req.message),
        tags: booked?.confirmed ? ["booking_requested", "appointment_booked"] : ["booking_requested"],
        appointment_booked: booked?.confirmed === true
      });

      // Appointment service unreachable or disabled → capture and hand over.
      if (!booked) {
        return {
          success: true,
          messages: [{ type: "text", text: bookingAckText(businessId) }],
          escalated: true,
          createLead: Boolean(created),
          leadScore: created?.score
        };
      }

      // Still missing a day or time — stay in booking mode so the next reply
      // is added to what we already know instead of starting over.
      if (!booked.confirmed) {
        const flowForSession = getActiveFlowForBusiness(businessId, "service_inquiry");
        if (flowForSession) {
          createSession({
            flowId: flowForSession.id,
            businessId,
            messengerId,
            platform,
            currentNodeId: null,
            state: {
              variables: {},
              booking: { collected: req.message },
              lead: created ? { id: created.leadId, score: created.score } : undefined
            }
          });
        }
      }

      return {
        success: true,
        messages: booked.messages,
        escalated: booked.escalated,
        createLead: Boolean(created),
        leadScore: created?.score
      };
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

    // Nothing matched an FAQ and nothing in the message says what they want.
    // Ask rather than guess: starting the flow here would open with a price
    // list and file a lead against a message we never understood.
    if (!INTENT_RE.test(req.message)) {
      return { success: true, messages: [{ type: "text", text: clarifyText() }], escalated: false };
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

  // The customer is answering "would you like to book?". Anything but a plain
  // "no" goes to the Appointment service to be booked for real. If that service
  // is unavailable we fall through to the flow, which still captures the
  // request and escalates.
  if (state.awaiting && BOOKING_QUESTIONS.has(state.awaiting) && !NO_RE.test(req.message.trim())) {
    const booked = await attemptBooking({
      businessId,
      messengerId,
      platform,
      text: req.message
    });

    if (booked) {
      const next: SessionState = { ...state, awaiting: undefined };
      if (booked.confirmed) {
        await markLeadBooked(businessId, state);
        updateSession(session.id, {
          state: { ...next, booking: undefined },
          currentNodeId: null,
          completed: true
        });
      } else {
        updateSession(session.id, {
          state: { ...next, booking: { collected: req.message } },
          currentNodeId: null
        });
      }
      return {
        success: true,
        messages: booked.messages,
        escalated: booked.escalated
      };
    }
  }

  // Mid-flow topic change: the customer asked a question instead of answering
  // the one we asked. Answer it from the owner's FAQs and re-ask, so they get
  // their answer without losing their place. Only fires while we are actually
  // waiting on a reply, and never when the message answers the current step.
  if (
    state.awaiting &&
    QUESTION_RE.test(req.message.trim()) &&
    !answersCurrentStep(flow, session.current_node_id, state, req.message)
  ) {
    const faq = await matchFaq(businessId, req.message);
    if (faq) {
      const messages: AgentMessage[] = [{ type: "text", text: faq.answer }];
      const question = awaitingQuestion(flow, state);
      if (question) {
        messages.push(
          renderQuestion(question, flow, state, req.platform_capabilities?.quick_replies === true)
        );
      }
      updateSession(session.id, { state }); // hold position, refresh activity
      return { success: true, messages, escalated: false };
    }
  }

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
          void appointmentClient.hintAppointment({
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
