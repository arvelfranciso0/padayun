import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/index.js";
import { analysisRun, concept, material, materialPage, plan, section, sessionBlock, topic, uploadGrant, user } from "../src/db/schema/index.js";
import { captureMailer, testAuth, testDatabaseUrl as url } from "./support.js";

/**
 * Checks the database itself refuses bad data, against the real migrations on
 * a real Postgres (test/global-setup.ts applies them). Needs TEST_DATABASE_URL
 * (CI provides one); skipped without it, so `npm test` still works with no
 * database around.
 */
describe.skipIf(!url)("database", () => {
  let database: ReturnType<typeof createDatabase>;

  beforeAll(() => {
    database = createDatabase(url!);
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    // Clearing users clears everything they own.
    await database.db.execute(sql`truncate "user" cascade`);
    await database.db.insert(user).values({ id: "user_a", name: "Mika Larsen", email: "mika@uni.edu" });
  });

  /** The Postgres constraint a failed insert broke (drizzle wraps the pg error in `cause`). */
  async function violation(work: Promise<unknown>) {
    try {
      await work;
    } catch (err) {
      const pg = (err as { cause?: { constraint?: string; code?: string } }).cause ?? (err as { constraint?: string; code?: string });
      return pg.constraint ?? pg.code;
    }
    throw new Error("expected the database to reject this write");
  }

  const newTopic = (overrides: Partial<typeof topic.$inferInsert> = {}) =>
    database.db
      .insert(topic)
      .values({ userId: "user_a", name: "BIO 101 midterm", kind: "exam", deadline: "2026-09-05", ...overrides })
      .returning();

  const newMaterial = async (overrides: Partial<typeof material.$inferInsert> = {}) => {
    const [t] = await newTopic();
    return database.db
      .insert(material)
      .values({ topicId: t!.id, sourceType: "pdf", fileName: "handout-3.pdf", ...overrides })
      .returning();
  };

  it("applies the migrations to an empty database", async () => {
    const { rows } = await database.pool.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema = 'public' order by table_name",
    );

    expect(rows.map((r) => r.table_name)).toEqual([
      "account",
      "adaptation",
      "analysis_run",
      "auth_code_failure",
      "auth_code_send",
      "concept",
      "concept_state",
      "entitlement",
      "entitlement_check",
      "feedback",
      "material",
      "material_page",
      "plan",
      "rate_limit",
      "section",
      "session",
      "session_block",
      "topic",
      "upload_grant",
      "user",
      "verification",
    ]);
  });

  describe("topic", () => {
    it("defaults to 40 minutes a night with Sundays off", async () => {
      const [row] = await newTopic();

      expect(row).toMatchObject({ minutesPerNight: 40, restWeekdays: [0], deadline: "2026-09-05" });
    });

    it("requires an owner", async () => {
      const code = await violation(
        database.db.execute(sql`insert into topic (name, kind, deadline) values ('No owner', 'exam', '2026-09-05')`),
      );

      expect(code).toBe("23502"); // not_null_violation
    });

    it("refuses an owner who doesn't exist", async () => {
      expect(await violation(newTopic({ userId: "nobody" }))).toBe("topic_user_id_user_id_fkey");
    });

    it("is deleted with its owner", async () => {
      await newTopic();

      await database.db.delete(user).where(eq(user.id, "user_a"));

      expect(await database.db.select().from(topic)).toEqual([]);
    });

    it.each([5, 125, 42])("rejects %i minutes a night (10–120, in steps of 5)", async (minutes) => {
      expect(await violation(newTopic({ minutesPerNight: minutes }))).toBe("topic_minutes_per_night");
    });

    it("rejects a weekday outside 0–6", async () => {
      expect(await violation(newTopic({ restWeekdays: [0, 7] }))).toBe("topic_rest_weekdays");
    });

    it("rejects a blank name", async () => {
      expect(await violation(newTopic({ name: "   " }))).toBe("topic_name_not_blank");
    });
  });

  describe("material", () => {
    it("starts with no analysis state: uploading is not consent to analyse", async () => {
      const [row] = await newMaterial();

      expect(row).toMatchObject({ status: null, analysisRequestedAt: null });
    });

    it("refuses an analysis status without the user's consent", async () => {
      expect(await violation(newMaterial({ status: "queued" }))).toBe("material_status_needs_consent");
    });

    it("refuses consent that didn't start an analysis", async () => {
      expect(await violation(newMaterial({ analysisRequestedAt: new Date() }))).toBe("material_status_needs_consent");
    });

    it("refuses a failure without a fix message", async () => {
      const failed = { analysisRequestedAt: new Date(), status: "failed" } as const;

      expect(await violation(newMaterial(failed))).toBe("material_failed_has_message");
      expect(await violation(newMaterial({ ...failed, failMessage: "  " }))).toBe("material_failed_has_message");
    });

    it("accepts a failure that says how to fix it", async () => {
      const [row] = await newMaterial({
        analysisRequestedAt: new Date(),
        status: "failed",
        failMessage: "Retake it in better light, or type the notes in.",
      });

      expect(row?.status).toBe("failed");
    });

    it("needs a URL for the link source type", async () => {
      expect(await violation(newMaterial({ sourceType: "link", fileName: null }))).toBe("material_link_has_url");
    });
  });

  describe("upload grant", () => {
    const grant = (sizeBytes: number, expiresAt: Date) =>
      database.db.insert(uploadGrant).values({ userId: "user_a", sizeBytes, expiresAt });

    it("refuses a grant for nothing, or one that expires before it was issued", async () => {
      expect(await violation(grant(0, new Date(Date.now() + 60_000)))).toBe("upload_grant_size_positive");
      expect(await violation(grant(10, new Date(Date.now() - 60_000)))).toBe("upload_grant_expires_after_issue");
    });

    it("outlives the material it was for, but not the account", async () => {
      await grant(10, new Date(Date.now() + 60_000));
      await database.db.delete(topic);
      expect(await database.db.select().from(uploadGrant)).toHaveLength(1);

      await database.db.delete(user);
      expect(await database.db.select().from(uploadGrant)).toEqual([]);
    });
  });

  describe("pages and sections", () => {
    it("allows each page number once per material", async () => {
      const [m] = await newMaterial();
      await database.db.insert(materialPage).values({ materialId: m!.id, pageNumber: 12 });

      expect(await violation(database.db.insert(materialPage).values({ materialId: m!.id, pageNumber: 12 }))).toBe(
        "material_page_material_id_page_number_unique",
      );
    });

    it("rejects a page range that runs backwards and an exam weight over 100", async () => {
      const [m] = await newMaterial();
      const base = { materialId: m!.id, title: "Nervous system", estimatedMinutes: 30 };

      expect(await violation(database.db.insert(section).values({ ...base, sortOrder: 1, pageStart: 14, pageEnd: 12 }))).toBe(
        "section_page_range",
      );
      expect(await violation(database.db.insert(section).values({ ...base, sortOrder: 2, examWeight: 101 }))).toBe(
        "section_exam_weight",
      );
    });
  });

  describe("concepts", () => {
    const newSection = async () => {
      const [m] = await newMaterial();
      const [s] = await database.db
        .insert(section)
        .values({ materialId: m!.id, title: "Cells", sortOrder: 0, estimatedMinutes: 20 })
        .returning();
      return s!;
    };
    const card = { name: "Lipid bilayer", lede: "Two layers of fat that keep the cell in." };

    it("holds one to three focus points", async () => {
      const s = await newSection();
      const at = (sortOrder: number, focusPoints: string[]) =>
        database.db.insert(concept).values({ ...card, sectionId: s.id, sortOrder, focusPoints });

      await at(0, ["one"]);
      await at(1, ["one", "two", "three"]);
      expect(await violation(at(2, []))).toBe("concept_focus_points_count");
      expect(await violation(at(3, ["1", "2", "3", "4"]))).toBe("concept_focus_points_count");
    });

    it("rejects a page range that runs backwards or starts before page 1", async () => {
      const s = await newSection();
      const at = (sortOrder: number, pageStart: number, pageEnd: number) =>
        database.db.insert(concept).values({ ...card, sectionId: s.id, sortOrder, focusPoints: ["x"], pageStart, pageEnd });

      expect(await violation(at(0, 5, 4))).toBe("concept_page_range");
      expect(await violation(at(1, 0, 4))).toBe("concept_page_start_positive");
    });
  });

  describe("plans", () => {
    const newPlan = async () => {
      const [m] = await newMaterial();
      const [s] = await database.db
        .insert(section)
        .values({ materialId: m!.id, title: "Cells", sortOrder: 0, estimatedMinutes: 20 })
        .returning();
      const values = { topicId: m!.topicId, startsOn: "2026-08-26", minutesPerNight: 40, restWeekdays: [0], neededMinutes: 25, sectionsKey: "k" };
      const [p] = await database.db.insert(plan).values(values).returning();
      return { plan: p!, section: s!, values };
    };

    it("is one per topic", async () => {
      const { values } = await newPlan();

      expect(await violation(database.db.insert(plan).values(values))).toBe("plan_topic_id_key");
    });

    it("refuses a session with no minutes, a part past its parts, a concept range that runs backwards, or half a completion", async () => {
      const { plan: p, section: s } = await newPlan();
      const at = (sortOrder: number, values: Partial<typeof sessionBlock.$inferInsert>) =>
        database.db
          .insert(sessionBlock)
          .values({ planId: p.id, sectionId: s.id, on: "2026-08-26", sortOrder, type: "learn", minutes: 20, ...values });

      await at(0, { firstConcept: 0, lastConcept: 1 });
      expect(await violation(at(1, { minutes: 0 }))).toBe("session_block_minutes_positive");
      expect(await violation(at(2, { part: 3, parts: 2 }))).toBe("session_block_part");
      expect(await violation(at(3, { part: 0 }))).toBe("session_block_part");
      expect(await violation(at(4, { firstConcept: 2, lastConcept: 1 }))).toBe("session_block_concepts");
      expect(await violation(at(5, { firstConcept: 0 }))).toBe("session_block_concepts");
      expect(await violation(at(6, { firstConcept: -1, lastConcept: 0 }))).toBe("session_block_concepts");
      expect(await violation(at(7, { completedAt: new Date() }))).toBe("session_block_completed");
      expect(await violation(at(8, { completedOn: "2027-01-01" }))).toBe("session_block_completed");
      expect(await violation(at(0, {}))).toBe("session_block_plan_id_on_sort_order_unique");
    });
  });

  describe("analysis run", () => {
    const run = (overrides: Partial<typeof analysisRun.$inferInsert> = {}) =>
      database.db.insert(analysisRun).values({
        userId: "user_a",
        pass: "sections",
        model: "claude-opus-5-5",
        inputTokens: 100,
        outputTokens: 10,
        costMicros: 600,
        ...overrides,
      });

    it("refuses negative counts", async () => {
      expect(await violation(run({ outputTokens: -1 }))).toBe("analysis_run_tokens_not_negative");
      expect(await violation(run({ costMicros: -1 }))).toBe("analysis_run_tokens_not_negative");
    });

    it("outlives the account it was for, so today's spend still counts after a deletion", async () => {
      await run();
      await database.db.delete(user);

      expect(await database.db.select({ userId: analysisRun.userId }).from(analysisRun)).toEqual([{ userId: null }]);
    });
  });

  it("deleting a topic deletes its materials, pages, sections and concepts", async () => {
    const [m] = await newMaterial();
    await database.db.insert(materialPage).values({ materialId: m!.id, pageNumber: 1 });
    const [s] = await database.db
      .insert(section)
      .values({ materialId: m!.id, title: "Cells", sortOrder: 1, estimatedMinutes: 20 })
      .returning();
    await database.db.insert(concept).values({ sectionId: s!.id, sortOrder: 0, name: "Cells", lede: "Units of life.", focusPoints: ["x"] });

    await database.db.delete(topic).where(eq(topic.id, m!.topicId));

    for (const table of [material, materialPage, section, concept]) {
      expect(await database.db.select().from(table)).toEqual([]);
    }
  });

  it("GET /ready answers 200 against the real database", async () => {
    const app = createApp({
      config: { CORS_ORIGINS: [], TRUST_PROXY: 0 },
      checks: { database: database.ping },
      auth: testAuth(database.db, captureMailer().mailer),
    });

    const res = await request(app).get("/ready");

    expect(res.status).toBe(200);
  });
});
