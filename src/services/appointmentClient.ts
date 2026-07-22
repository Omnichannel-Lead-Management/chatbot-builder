/**
 * Best-effort "hint" to the Appointment service when a flow reaches a
 * trigger_service node. Fire-and-forget; never throws. The customer still
 * receives the flow's booking prompt regardless.
 */
const APPOINTMENT_SERVICE_URL = process.env.APPOINTMENT_SERVICE_URL ?? "http://localhost:3005";
const TIMEOUT_MS = 3000;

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
