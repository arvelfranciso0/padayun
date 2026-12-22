import { pgTable, text, uuid, varchar } from "drizzle-orm/pg-core";

export const user = pgTable("user", {
    id: uuid("").primaryKey().defaultRandom(),
    email:varchar().unique().notNull(),
    name:text()
})