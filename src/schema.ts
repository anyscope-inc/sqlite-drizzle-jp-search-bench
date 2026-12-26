import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

export const courses = sqliteTable(
  "courses",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    brandSlug: text("brand_slug").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    prefecture: text("prefecture").notNull(),
    priceYen: integer("price_yen").notNull(),
    isOnline: integer("is_online", { mode: "boolean" }).notNull(),
    bigramText: text("bigram_text").notNull(),
  },
  (table) => [
    index("idx_courses_pref_price_online").on(
      table.prefecture,
      table.priceYen,
      table.isOnline
    ),
  ]
);

export const tags = sqliteTable("tags", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
});

export const courseTags = sqliteTable(
  "course_tags",
  {
    courseId: integer("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    tagId: integer("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.courseId, table.tagId] }),
    index("idx_course_tags_tag_course").on(table.tagId, table.courseId),
  ]
);

export const PRAGMA_STATEMENTS = [
  "PRAGMA journal_mode = WAL;",
  "PRAGMA synchronous = NORMAL;",
  "PRAGMA temp_store = MEMORY;",
  "PRAGMA cache_size = -64000;",
] as const;

export const FTS5_DDL_STATEMENTS = [
  `CREATE VIRTUAL TABLE IF NOT EXISTS courses_fts_trigram USING fts5(
    title,
    summary,
    content='courses',
    content_rowid='id',
    tokenize='trigram'
  );`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS courses_fts_bigram USING fts5(
    bigram_text,
    content='courses',
    content_rowid='id',
    tokenize='unicode61'
  );`,
] as const;

export const FTS5_REBUILD_STATEMENTS = [
  "INSERT INTO courses_fts_trigram(courses_fts_trigram) VALUES('rebuild');",
  "INSERT INTO courses_fts_bigram(courses_fts_bigram) VALUES('rebuild');",
] as const;
