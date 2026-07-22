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
    { id: "t9", type: "trigger_service", service: "appointment", message: "Would you like to book a free trial class?" }
  ]
};
