/**
 * Best-effort "hint" to the Appointment service when a flow reaches a
 * trigger_service node. Fire-and-forget; never throws. The customer still
 * receives the flow's booking prompt regardless.
 */
const APPOINTMENT_SERVICE_URL = process.env.APPOINTMENT_SERVICE_URL ?? "http://localhost:3005";
const TIMEOUT_MS = 3000;
// Booking goes through an LLM date parse on the Appointment side, so it needs a
// far longer budget than the fire-and-forget hint below.
const BOOKING_TIMEOUT_MS = Number(process.env.APPOINTMENT_BOOKING_TIMEOUT_MS ?? 15000);

interface RawMessage {
  type?: string;
  text?: string;
  quick_replies?: Array<{ label: string; value?: string }>;
}

export interface BookingReply {
  messages: RawMessage[];
  escalated: boolean;
  /** The Appointment service actually created the row, not just asked for more. */
  confirmed: boolean;
}

function integrationDisabled(): boolean {
  return (
    process.env.NODE_ENV === "test" || process.env.APPOINTMENT_INTEGRATION_ENABLED === "false"
  );
}

/**
 * Book directly through the Appointment service's REST API, using a date/time
 * we parsed ourselves. This is the fast path: no LLM is involved on either
 * side, so it works even when Gemini is rate-limited. The service still owns
 * the opening-hours and availability checks (409 = taken, 422 = closed).
 */
export async function createAppointment(params: {
  business_id: string;
  customer_name: string;
  service: string;
  start_iso: string;
  end_iso: string;
  notes?: string;
}): Promise<{ status: "created" | "conflict" | "closed" | "error"; message?: string }> {
  if (integrationDisabled()) return { status: "error" };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS * 2);
  try {
    const res = await fetch(`${APPOINTMENT_SERVICE_URL}/api/appointments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        businessId: params.business_id,
        customerName: params.customer_name,
        service: params.service,
        startTime: params.start_iso,
        endTime: params.end_iso,
        notes: params.notes
      }),
      signal: controller.signal
    });

    if (res.status === 201) return { status: "created" };
    if (res.status === 409) return { status: "conflict" };
    if (res.status === 422) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null;
      return { status: "closed", message: body?.message };
    }
    return { status: "error" };
  } catch (err) {
    console.warn(
      "[appointmentClient] createAppointment failed:",
      err instanceof Error ? err.message : String(err)
    );
    return { status: "error" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ask the Appointment service to make a real booking. It owns the date/time
 * parsing, the opening-hours and availability checks, and the appointment row —
 * this just relays the customer's words and hands back whatever it replies
 * (a confirmation, a request for the missing day/time, or free slots when the
 * requested one is taken). Returns null if it is unreachable or disabled, so
 * the caller can fall back to a human handoff.
 */
export async function bookViaChat(params: {
  business_id: string;
  messenger_id: string;
  platform: string;
  message: string;
}): Promise<BookingReply | null> {
  if (integrationDisabled()) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BOOKING_TIMEOUT_MS);
  try {
    const res = await fetch(`${APPOINTMENT_SERVICE_URL}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        business_id: params.business_id,
        messenger_id: params.messenger_id,
        platform: params.platform,
        message: params.message
      }),
      signal: controller.signal
    });
    if (!res.ok) return null;

    const data = (await res.json()) as { messages?: RawMessage[]; escalated?: boolean };
    const messages = (data.messages ?? []).filter(
      (m) => typeof m?.text === "string" && m.text.trim().length > 0
    );
    if (messages.length === 0) return null;

    // The Appointment service confirms with "Booked — <service> on <when> ...".
    const confirmed = messages.some((m) => /^\s*booked\b/i.test(m.text ?? ""));
    return { messages, escalated: Boolean(data.escalated), confirmed };
  } catch (err) {
    console.warn(
      "[appointmentClient] booking failed:",
      err instanceof Error ? err.message : String(err)
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function hintAppointment(params: {
  business_id: string;
  messenger_id: string;
  platform: string;
}): Promise<void> {
  if (process.env.NODE_ENV === "test" || process.env.APPOINTMENT_INTEGRATION_ENABLED === "false") {
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    await fetch(`${APPOINTMENT_SERVICE_URL}/api/appointments/interest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
      signal: controller.signal
    });
  } catch (err) {
    console.warn("[appointmentClient] hint failed:", err instanceof Error ? err.message : String(err));
  } finally {
    clearTimeout(timer);
  }
}
