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
    { id: "n2", type: "message", content: "• Basic – Rs. 1,500\n• Standard – Rs. 3,000\n• Premium – Rs. 5,000", next: "n3" },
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
    {
      id: "n9",
      type: "trigger_service",
      service: "appointment",
      message: "Would you like to book an appointment? Our hours are {{business_hours}}."
    }
  ]
};
