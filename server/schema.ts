import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * A wish is anonymous: `author` is the name typed on the form, not an account.
 * Anyone can edit or remove any wish; Turnstile and rate limits protect writes.
 */
export const wishes = sqliteTable(
  "wishes",
  {
    id: text("id").primaryKey(),
    author: text("author").notNull(),
    name: text("name").notNull(),
    link: text("link").notNull(),
    createdAt: text("created_at").notNull(),
    /** Null until the wish is first edited. */
    updatedAt: text("updated_at"),
  },
  (table) => [
    index("wishes_created_at_idx").on(table.createdAt),
    index("wishes_author_idx").on(table.author),
  ],
);
