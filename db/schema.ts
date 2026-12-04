import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * One private sync space per sync key. The key itself is never stored, only
 * its SHA-256 hash. `data` holds the task list as JSON; `revision` lets
 * concurrent writers detect each other and merge instead of overwriting.
 */
export const syncSpaces = sqliteTable("sync_spaces", {
  id: text("id").primaryKey(),
  data: text("data").notNull(),
  timezone: text("timezone"),
  revision: integer("revision").notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
});
