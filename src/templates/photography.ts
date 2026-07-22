import type { FlowDefinition } from "../types";

/** Photography sector template — package types + event booking interest. */
export const photographyFlow: FlowDefinition = {
  id: "tmpl_photo_packages",
  name: "Photography Packages",
  sector: "photography",
  trigger_intents: ["service_inquiry", "pricing"],
  start: "p1",
  variables: { business_name: "Lens & Light Studio" },
  nodes: [
    { id: "p1", type: "message", content: "Welcome to {{business_name}} 📸 Our packages:", next: "p2" },
    { id: "p2", type: "message", content: "• Portrait – Rs. 8,000\n• Wedding – Rs. 60,000\n• Event – Rs. 25,000", next: "p3" },
    {
      id: "p3",
      type: "question",
      content: "What type of shoot are you planning?",
      wait_for_response: true,
      store_as: "shoot_type",
      quick_replies: [{ label: "Portrait" }, { label: "Wedding" }, { label: "Event" }],
      next: "p4"
    },
    {
      id: "p4",
      type: "branch",
      conditions: [
        { keyword: "wedding", next: "p5" },
        { keyword: "event", next: "p6" },
        { keyword: "portrait", next: "p7" },
        { default: true, next: "p8" }
      ]
    },
    { id: "p5", type: "message", content: "Congratulations! Our wedding package covers full-day coverage + album.", action: "update_lead_score", action_params: { score_increment: 20, tags: ["premium_interest"] }, next: "p9" },
    { id: "p6", type: "message", content: "Our event package covers up to 4 hours of coverage.", action: "update_lead_score", action_params: { score_increment: 15 }, next: "p9" },
    { id: "p7", type: "message", content: "Portrait sessions run about 1 hour with 10 edited photos.", action: "update_lead_score", action_params: { score_increment: 10 }, next: "p9" },
    { id: "p8", type: "message", content: "We shoot portraits, weddings and events — happy to help!", next: "p9" },
    { id: "p9", type: "trigger_service", service: "appointment", message: "Would you like to check our availability?" }
  ]
};
