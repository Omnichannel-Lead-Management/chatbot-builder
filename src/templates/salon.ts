import type { FlowDefinition } from "../types";

/**
 * Salon sector template — the primary demo flow (Scenario A).
 * Pricing → package question → keyword branch → premium scoring → booking handoff.
 */
export const salonFlow: FlowDefinition = {
  id: "tmpl_salon_pricing",
  name: "Salon Pricing & Booking",
  sector: "salon",
  trigger_intents: ["service_inquiry", "pricing"],
  start: "n1",
  variables: {
    business_name: "Elegant Salon",
    business_hours: "9 AM – 6 PM, Mon–Sat"
  },
  nodes: [
    { id: "n1", type: "message", content: "Welcome to {{business_name}}! 💇 We offer three packages:", next: "n2" },
    { id: "n2", type: "message", content: "• Basic – Rs. 1,500\n• Standard – Rs. 3,000\n• Premium – Rs. 5,000", next: "n2b" },
    // If the opening message already named a package ("tell me about the
    // premium package"), skip straight to it instead of asking a question the
    // customer has already answered. The generic pricing keywords are listed
    // explicitly so the common openers resolve here without an LLM round-trip.
    {
      id: "n2b",
      type: "branch",
      conditions: [
        { keyword: "premium", next: "n5" },
        { keyword: "standard", next: "n6" },
        { keyword: "basic", next: "n7" },
        { keyword: "price", next: "n3" },
        { keyword: "cost", next: "n3" },
        { keyword: "how much", next: "n3" },
        { keyword: "package", next: "n3" },
        { keyword: "service", next: "n3" },
        { default: true, next: "n3" }
      ]
    },
    {
      id: "n3",
      type: "question",
      content: "Which package are you interested in?",
      wait_for_response: true,
      store_as: "package_choice",
      quick_replies: [{ label: "Basic" }, { label: "Standard" }, { label: "Premium" }],
      next: "n4"
    },
    {
      id: "n4",
      type: "branch",
      conditions: [
        { keyword: "premium", next: "n5" },
        { keyword: "standard", next: "n6" },
        { keyword: "basic", next: "n7" },
        { default: true, next: "n8" }
      ]
    },
    {
      id: "n5",
      type: "message",
      content: "Great choice! Premium includes haircut + styling + hair treatment.",
      action: "update_lead_score",
      action_params: { score_increment: 20, tags: ["premium_interest"] },
      next: "n9"
    },
    {
      id: "n6",
      type: "message",
      content: "Standard includes haircut + styling.",
      action: "update_lead_score",
      action_params: { score_increment: 10 },
      next: "n9"
    },
    { id: "n7", type: "message", content: "Basic includes a professional haircut.", next: "n9" },
    { id: "n8", type: "message", content: "No problem — I can tell you about any package, and our team can help further.", next: "n9" },
    // Booking hand-off. This has to be a real `question` node: a
    // `trigger_service` node ends the flow, so asking here and then closing the
    // session left the customer replying into a conversation that no longer
    // existed. The chatbot cannot book a slot itself — it tags the lead and
    // escalates, so a human confirms the time.
    {
      id: "n9",
      type: "question",
      content: "Would you like to book an appointment? We're open {{business_hours}}.",
      wait_for_response: true,
      store_as: "booking_choice",
      quick_replies: [{ label: "Yes, please" }, { label: "No thanks" }],
      next: "n10"
    },
    {
      id: "n10",
      type: "branch",
      conditions: [
        { keyword: "no", next: "n12" },
        { keyword: "yes", next: "n11" },
        { keyword: "book", next: "n11" },
        // A bare time ("9.30am") is a yes — it says when, not whether.
        { default: true, next: "n11" }
      ]
    },
    {
      id: "n11",
      type: "action",
      action: "set_tags",
      action_params: { tags: ["booking_requested"] },
      content: "Perfect — I'll pass your details to our team so they can confirm the time.",
      next: "n13"
    },
    {
      id: "n12",
      type: "message",
      content: "No problem! Ask me anything else — prices, services or opening hours."
    },
    { id: "n13", type: "trigger_service", service: "appointment", next: "n14" },
    {
      id: "n14",
      type: "escalate",
      content: "Someone from our team will confirm your slot shortly. We're open {{business_hours}}."
    }
  ]
};
