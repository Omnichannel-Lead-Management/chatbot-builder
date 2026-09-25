import type { FlowDefinition } from "../types";

/** Tutor sector template — course fees + schedule inquiry → trial booking. */
export const tutorFlow: FlowDefinition = {
  id: "tmpl_tutor_courses",
  name: "Tutor Course Info",
  sector: "tutor",
  trigger_intents: ["service_inquiry", "pricing"],
  start: "t1",
  variables: { business_name: "BrightMinds Tutoring" },
  nodes: [
    { id: "t1", type: "message", content: "Hi! {{business_name}} offers these courses:", next: "t2" },
    { id: "t2", type: "message", content: "• Maths – Rs. 2,000/month\n• Science – Rs. 2,500/month\n• English – Rs. 1,800/month", next: "t3" },
    {
      id: "t3",
      type: "question",
      content: "Which subject would you like details on?",
      wait_for_response: true,
      store_as: "subject",
      quick_replies: [{ label: "Maths" }, { label: "Science" }, { label: "English" }],
      next: "t4"
    },
    {
      id: "t4",
      type: "branch",
      conditions: [
        { keyword: "math", next: "t5" },
        { keyword: "science", next: "t6" },
        { keyword: "english", next: "t7" },
        { default: true, next: "t8" }
      ]
    },
    { id: "t5", type: "message", content: "Maths runs Mon/Wed/Fri evenings, small groups of 6.", action: "update_lead_score", action_params: { score_increment: 15 }, next: "t9" },
    { id: "t6", type: "message", content: "Science runs Tue/Thu evenings with lab sessions.", action: "update_lead_score", action_params: { score_increment: 15 }, next: "t9" },
    { id: "t7", type: "message", content: "English runs weekend mornings, focused on grammar + speaking.", action: "update_lead_score", action_params: { score_increment: 15 }, next: "t9" },
    { id: "t8", type: "message", content: "We have Maths, Science and English classes — happy to share any schedule.", next: "t9" },
    // A real `question` node, not `trigger_service` — see the note in salon.ts.
    {
      id: "t9",
      type: "question",
      content: "Would you like to book a free trial class?",
      wait_for_response: true,
      store_as: "trial_choice",
      quick_replies: [{ label: "Yes, please" }, { label: "No thanks" }],
      next: "t10"
    },
    {
      id: "t10",
      type: "branch",
      conditions: [
        { keyword: "no", next: "t12" },
        { keyword: "yes", next: "t11" },
        { keyword: "book", next: "t11" },
        { default: true, next: "t11" }
      ]
    },
    {
      id: "t11",
      type: "action",
      action: "set_tags",
      action_params: { tags: ["trial_requested"] },
      content: "Great — I'll pass your details to our team so they can confirm a slot.",
      next: "t13"
    },
    {
      id: "t12",
      type: "message",
      content: "No problem! Ask me anything else — subjects, schedules or fees."
    },
    { id: "t13", type: "trigger_service", service: "appointment", next: "t14" },
    {
      id: "t14",
      type: "escalate",
      content: "Someone from our team will confirm your trial class shortly."
    }
  ]
};
