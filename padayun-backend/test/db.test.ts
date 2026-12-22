import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/index.js";
import { material, materialPage, section, topic } from "../src/db/schema/index.js";

/**
 * Runs the real migrations against a real Postgres and checks the database
 * itself refuses bad data. Needs TEST_DATABASE_URL (CI provides one); skipped
 * without it, so `npm test` still works with no database around.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("database", () => {
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    // These tests drop every table. Refuse anything that isn't clearly a test database.
    const name = new URL(url!).pathname.slice(1);
    if (!/test/i.test(name)) {
      throw new Error(`TEST_DATABASE_URL must point at a database with "test" in its name, got "${name}"`);
    }
    database = createDatabase(url!);
    await database.db.execute(sql`drop schema if exists public cascade`);
    await database.db.execute(sql`drop schema if exists drizzle cascade`);
    await database.db.execute(sql`create schema public`);
    await migrate(database.db, { migrationsFolder: "./drizzle" });
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    await database.db.execute(sql`truncate topic cascade`);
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

    expect(rows.map((r) => r.table_name)).toEqual(["material", "material_page", "section", "topic"]);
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

  it("deleting a topic deletes its materials, pages and sections", async () => {
    const [m] = await newMaterial();
    await database.db.insert(materialPage).values({ materialId: m!.id, pageNumber: 1 });
    await database.db.insert(section).values({ materialId: m!.id, title: "Cells", sortOrder: 1, estimatedMinutes: 20 });

    await database.db.delete(topic).where(eq(topic.id, m!.topicId));

    for (const table of [material, materialPage, section]) {
      expect(await database.db.select().from(table)).toEqual([]);
    }
  });

  it("GET /ready answers 200 against the real database", async () => {
    const app = createApp({
      config: { CORS_ORIGINS: [], TRUST_PROXY: 0 },
      checks: { database: database.ping },
    });

    const res = await request(app).get("/ready");

    expect(res.status).toBe(200);
  });
});
