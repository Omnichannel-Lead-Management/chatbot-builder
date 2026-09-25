/**
 * Deterministic date/time parser for booking messages.
 *
 * The Appointment service parses booking text with Gemini, which is both slow
 * and — as seen in practice — prone to 503s under load. Everyday phrasings like
 * "9.30AM on tuesday" or "tomorrow at 3pm" do not need a language model, so we
 * resolve those here and book through the REST API instead. Anything this
 * cannot read is still handed to the Appointment service's own chat endpoint.
 *
 * All times are the BUSINESS's local time; the caller converts to UTC using
 * BUSINESS_UTC_OFFSET_MINUTES, matching how the Appointment service stores rows.
 */

export interface ParsedBooking {
  /** Local date, YYYY-MM-DD. */
  date: string;
  /** Local time, HH:MM (24h). */
  time: string;
}

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6
};

/** Whole-word check, so "tuesday" never matches inside another word. */
function hasWord(haystack: string, word: string): boolean {
  return haystack.split(/[^a-z]+/).includes(word);
}

function offsetMinutes(): number {
  const raw = Number(process.env.BUSINESS_UTC_OFFSET_MINUTES ?? 0);
  return Number.isFinite(raw) ? raw : 0;
}

/** "Now" in the business's local timezone, as a UTC-shifted Date for date math. */
function localNow(): Date {
  return new Date(Date.now() + offsetMinutes() * 60 * 1000);
}

function toLocalDateString(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 24 * 60 * 60 * 1000);
}

/** Extract HH:MM (24h) from "9.30am", "9:30 AM", "3pm", "at 9". */
function parseTime(message: string): string | null {
  const m = message.toLowerCase();

  // 9.30am / 9:30 pm / 09.30
  const withMinutes = m.match(/\b(\d{1,2})[:.](\d{2})\s*(am|pm)?\b/);
  if (withMinutes) {
    let hour = Number(withMinutes[1]);
    const minute = Number(withMinutes[2]);
    const meridiem = withMinutes[3];
    if (minute > 59) return null;
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
    if (hour > 23) return null;
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  }

  // 3pm / 9 am
  const hourOnly = m.match(/\b(\d{1,2})\s*(am|pm)\b/);
  if (hourOnly) {
    let hour = Number(hourOnly[1]);
    const meridiem = hourOnly[2];
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
    if (hour > 23) return null;
    return `${String(hour).padStart(2, "0")}:00`;
  }

  // "at 9" / "at 14" — bare hour, only when explicitly introduced by "at".
  const bare = m.match(/\bat\s+(\d{1,2})\b(?!\s*[:.]\d)/);
  if (bare) {
    const hour = Number(bare[1]);
    if (hour > 23) return null;
    return `${String(hour).padStart(2, "0")}:00`;
  }

  return null;
}

/** Extract a local YYYY-MM-DD from "tuesday", "tomorrow", "on 25/12", "2026-08-25". */
function parseDate(message: string): string | null {
  const m = message.toLowerCase();
  const now = localNow();

  if (/\btoday\b|\btonight\b/.test(m)) return toLocalDateString(now);
  if (/\btomorrow\b/.test(m)) return toLocalDateString(addDays(now, 1));

  const iso = m.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  // 25/12 or 25/12/2026 (day-first, the common convention here)
  const slash = m.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/);
  if (slash) {
    const day = Number(slash[1]);
    const month = Number(slash[2]);
    const year = slash[3] ? Number(slash[3]) : now.getUTCFullYear();
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }

  // Weekday name → the NEXT occurrence (today counts only if still upcoming,
  // which the caller re-checks once the time is known).
  for (const [name, target] of Object.entries(WEEKDAYS)) {
    if (hasWord(m, name)) {
      const current = now.getUTCDay();
      let delta = (target - current + 7) % 7;
      if (delta === 0) delta = 7; // "tuesday" said on a Tuesday means next week
      return toLocalDateString(addDays(now, delta));
    }
  }

  return null;
}

/**
 * Read a date AND time out of the message. Returns null unless both are found —
 * a partial result would book the wrong slot, so those go to the LLM path.
 */
export function parseBooking(message: string): ParsedBooking | null {
  const time = parseTime(message);
  if (!time) return null;
  const date = parseDate(message);
  if (!date) return null;
  return { date, time };
}

/**
 * Same as parseBooking, but for a booking spread over several turns.
 *
 * The newest message always wins. Concatenating the turns and parsing the whole
 * string would keep matching the FIRST time mentioned, so a customer told
 * "9am is taken" who replies "10am" would be re-booked into 9am forever.
 * `earlier` only supplies the half the latest message leaves out — the usual
 * case being a bare "10am" that still needs yesterday's "tomorrow".
 */
export function parseBookingWithContext(
  latest: string,
  earlier: string
): ParsedBooking | null {
  const time = parseTime(latest) ?? parseTime(earlier);
  const date = parseDate(latest) ?? parseDate(earlier);
  if (!time || !date) return null;
  return { date, time };
}

/** Convert business-local date+time to the UTC instant the API expects. */
export function toUtcIso(date: string, time: string): string | null {
  const asUtc = new Date(`${date}T${time}:00.000Z`);
  if (Number.isNaN(asUtc.getTime())) return null;
  return new Date(asUtc.getTime() - offsetMinutes() * 60 * 1000).toISOString();
}
