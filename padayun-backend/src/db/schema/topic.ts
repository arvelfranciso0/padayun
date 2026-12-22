import { pgTable, pgEnum, uuid, text, integer, date, timestamp } from "drizzle-orm/pg-core";

export const topicKind = pgEnum("topic_kind", [
  "exam",
  "discussion",
  "presentation",
  "assignment",
  "certification",
  "personal",
]);

export const topic = pgTable("topic", {
  id: uuid("id").primaryKey().defaultRandom(),      
  name: text("name").notNull(),
  kind: topicKind("kind").notNull(),              
  deadline: date("deadline").notNull(),           
  minutesPerNight: integer("minutes_per_night").notNull(),
  restDays: integer("rest_days").notNull().default(1), 
  createdAt: timestamp("created_at").notNull().defaultNow(),
});