import { describe, expect, it } from "vitest";

import { addDays, addYears, isCalendarDate } from "../src/lib/calendar-date.js";
import { HttpError } from "../src/lib/http-error.js";
import type { TopicRepository, TopicRow } from "../src/repositories/topic-repository.js";
import { createTopicService } from "../src/services/topic-service.js";

/** The rules that need no database: real dates, and the deadline window against a fixed clock. */

describe("calendar dates", () => {
  it.each(["2026-12-22", "2028-02-29", "2027-12-31"])("accepts %s", (date) => {
    expect(isCalendarDate(date)).toBe(true);
  });

  it.each(["2027-02-29", "2026-13-01", "2026-04-31", "2026-1-5", "26-12-22", "2026-12-22T00:00:00Z", ""])(
    "refuses %j",
    (date) => {
      expect(isCalendarDate(date)).toBe(false);
    },
  );

  it("moves by days across months and years, and by years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addYears("2026-12-22", 2)).toBe("2028-12-22");
    expect(addYears("2028-02-29", 1)).toBe("2029-03-01");
  });
});

describe("the deadline window", () => {
  /** A repository that stores nothing and hands back what it was given. */
  const fakeRepository = {
    insert: async (userId: string, values: object) => ({ id: "t", userId, ...values }) as TopicRow,
  } as unknown as TopicRepository;

  /** 23:30 UTC on the 22nd: already the 23rd in Manila, still the 22nd in Honolulu. */
  const service = createTopicService({ topics: fakeRepository, now: () => new Date("2026-12-22T23:30:00Z") });

  const create = (deadline: string) =>
    service.create("user_a", { kind: "exam", name: "BIO 101", deadline, minutesPerNight: 40, restWeekdays: [0] });

  async function refusal(work: Promise<unknown>) {
    const err = await work.then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(HttpError);
    return (err as HttpError).code;
  }

  it.each(["2026-12-21", "2026-12-22", "2026-12-23", "2028-12-22"])("accepts %s", async (deadline) => {
    await expect(create(deadline)).resolves.toMatchObject({ deadline });
  });

  it("refuses two days before the server's date", async () => {
    expect(await refusal(create("2026-12-20"))).toBe("deadline_in_past");
  });

  it("allows two years from Manila's date, which is already the 23rd", async () => {
    // 07:30 on the 23rd in Manila: two years from their today is 2028-12-23.
    await expect(create("2028-12-23")).resolves.toMatchObject({ deadline: "2028-12-23" });
  });

  it("refuses more than two years and a day out", async () => {
    expect(await refusal(create("2028-12-24"))).toBe("deadline_too_far");
  });
});
