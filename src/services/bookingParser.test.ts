import { describe, expect, test, beforeAll } from "bun:test";
import { parseBooking, parseBookingWithContext, toUtcIso } from "./bookingParser";

beforeAll(() => {
  process.env.BUSINESS_UTC_OFFSET_MINUTES = "330"; // Sri Lanka, UTC+05:30
});

describe("parseBooking", () => {
  test("reads '9.30AM on tuesday'", () => {
    const p = parseBooking("book appointment at 9.30AM on tuesday");
    expect(p?.time).toBe("09:30");
    expect(p?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("reads 'tomorrow at 3pm'", () => {
    const p = parseBooking("can I come tomorrow at 3pm");
    expect(p?.time).toBe("15:00");
  });

  test("reads a bare hour introduced by 'at'", () => {
    const p = parseBooking("put an appointment at 9 on thursday");
    expect(p?.time).toBe("09:00");
  });

  test("handles 24h times", () => {
    expect(parseBooking("monday 14:00")?.time).toBe("14:00");
  });

  test("returns null when the time is missing", () => {
    expect(parseBooking("book me in on tuesday")).toBeNull();
  });

  test("returns null when the day is missing", () => {
    expect(parseBooking("book me at 9.30am")).toBeNull();
  });

  test("rejects nonsense times", () => {
    expect(parseBooking("book at 99:99 on friday")).toBeNull();
  });
});

describe("toUtcIso", () => {
  test("shifts business-local time back to UTC", () => {
    // 09:30 local at UTC+05:30 is 04:00 UTC.
    expect(toUtcIso("2030-06-11", "09:30")).toBe("2030-06-11T04:00:00.000Z");
  });

  test("rejects an unparseable date", () => {
    expect(toUtcIso("not-a-date", "09:30")).toBeNull();
  });
});

describe("parseBookingWithContext", () => {
  test("the newest message's time wins over an earlier one", () => {
    // The customer was told 9am was taken and replied "10am". Parsing the
    // concatenated thread would re-read 9am and re-book the same clash.
    const earlier = "book me tomorrow at 9am";
    expect(parseBooking(`${earlier} 10am`)?.time).toBe("09:00");
    expect(parseBookingWithContext("10am", earlier)?.time).toBe("10:00");
  });

  test("keeps the day from the earlier turn when the reply is time-only", () => {
    const first = parseBooking("book me tomorrow at 9am")!;
    const retry = parseBookingWithContext("10am", "book me tomorrow at 9am")!;
    expect(retry.date).toBe(first.date);
    expect(retry.time).toBe("10:00");
  });

  test("the newest message's day wins too", () => {
    const earlier = "book me tomorrow at 9am";
    expect(parseBookingWithContext("friday instead", earlier)?.time).toBe("09:00");
    expect(parseBookingWithContext("friday at 2pm", earlier)?.time).toBe("14:00");
  });

  test("returns null when neither turn supplies a time", () => {
    expect(parseBookingWithContext("sometime next month", "book me please")).toBeNull();
  });
});
