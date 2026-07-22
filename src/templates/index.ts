import type { FlowDefinition } from "../types";
import { salonFlow } from "./salon";
import { tutorFlow } from "./tutor";
import { photographyFlow } from "./photography";

export interface SectorTemplate {
  sector: string;
  flow: FlowDefinition;
}

/** All sector templates shipped with the service. */
export const SECTOR_TEMPLATES: SectorTemplate[] = [
  { sector: "salon", flow: salonFlow },
  { sector: "tutor", flow: tutorFlow },
  { sector: "photography", flow: photographyFlow }
];

export function getTemplateBySector(sector: string): SectorTemplate | undefined {
  return SECTOR_TEMPLATES.find((t) => t.sector === sector);
}

export { salonFlow, tutorFlow, photographyFlow };
