import type { FlowDefinition, SessionState } from "../types";

/**
 * Replace {{var}} placeholders in flow text with values from the flow's static
 * variables (overridden by anything the customer supplied during the session).
 * Unknown placeholders collapse to an empty string.
 */
export function interpolate(text: string, flow: FlowDefinition, state: SessionState): string {
  const vars: Record<string, string> = {
    ...(flow.variables ?? {}),
    ...(state.variables ?? {})
  };
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_match, key: string) =>
    key in vars ? String(vars[key]) : ""
  );
}
