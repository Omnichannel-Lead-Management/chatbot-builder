import { SECTOR_TEMPLATES } from "../templates";
import { createFlow, getFlow, getActiveFlowForBusiness, attachTemplate } from "./flows";
import { listFaqs, createFaq } from "./faqs";

const DEFAULT_BUSINESS_ID = process.env.DEFAULT_BUSINESS_ID ?? "biz_demo_salon";
const TEMPLATE_BUSINESS_ID = "__templates__"; // sentinel tenant for reusable templates

// A handful of realistic salon FAQs so the demo business answers common questions.
// (An owner would add these via /admin — this just makes the out-of-box demo useful.)
const DEMO_FAQS = [
  {
    question: "What are your opening hours?",
    answer: "We're open 9 AM – 6 PM, Monday to Saturday. Closed on Sundays.",
    keywords: ["hours", "open", "opening", "timing", "close", "closing"]
  },
  {
    question: "Where are you located?",
    answer: "We're at 123 Galle Road, Colombo 03. Parking is available right next door.",
    keywords: ["location", "located", "address", "where", "directions", "find you"]
  },
  {
    question: "What services do you offer?",
    answer:
      "We offer haircuts, styling, hair treatments, and coloring — bundled into our Basic, Standard, and Premium packages.",
    keywords: ["services", "offer", "provide"]
  },
  {
    question: "Do you do hair coloring?",
    answer: "Yes! Hair coloring starts at Rs. 2,500 depending on length and style.",
    keywords: ["color", "colour", "dye", "highlight"]
  },
  {
    question: "How can I pay?",
    answer: "We accept cash and all major credit and debit cards.",
    keywords: ["pay", "payment", "card", "cash"]
  },
  {
    question: "Do I need an appointment?",
    answer: "Walk-ins are welcome, but booking ahead guarantees your slot — just let us know a time!",
    keywords: ["appointment", "booking", "reserve", "slot", "walk in", "walk-in"]
  }
];

/**
 * Seed the reusable sector templates (is_template=1) and attach the salon flow
 * to the demo business so the out-of-the-box /chat demo works. Idempotent.
 */
export function seedTemplates(): void {
  for (const template of SECTOR_TEMPLATES) {
    const id = template.flow.id ?? `tmpl_${template.sector}`;
    if (getFlow(id)) continue;
    createFlow({
      id,
      business_id: TEMPLATE_BUSINESS_ID,
      name: template.flow.name ?? `${template.sector} flow`,
      sector: template.sector,
      flow: template.flow,
      trigger_intents: template.flow.trigger_intents,
      is_active: false,
      is_template: true,
      created_by: "seed"
    });
  }

  if (!getActiveFlowForBusiness(DEFAULT_BUSINESS_ID)) {
    attachTemplate(DEFAULT_BUSINESS_ID, "salon", "seed");
    console.log(`🌱 Attached salon flow to demo business "${DEFAULT_BUSINESS_ID}"`);
  }

  // Seed demo FAQs (per-question, so we add missing ones without duplicating or
  // clobbering any the owner already created).
  const existingQuestions = new Set(
    listFaqs(DEFAULT_BUSINESS_ID).map((f) => f.question.trim().toLowerCase())
  );
  let added = 0;
  for (const f of DEMO_FAQS) {
    if (existingQuestions.has(f.question.trim().toLowerCase())) continue;
    createFaq({ business_id: DEFAULT_BUSINESS_ID, ...f });
    added += 1;
  }
  if (added > 0) console.log(`🌱 Seeded ${added} demo FAQs for "${DEFAULT_BUSINESS_ID}"`);
}
