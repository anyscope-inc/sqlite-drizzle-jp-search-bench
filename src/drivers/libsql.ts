import fs from "node:fs";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { and, asc, eq, like, lte, or, sql } from "drizzle-orm";
import {
  courses,
  courseTags,
  FTS5_DDL_STATEMENTS,
  FTS5_REBUILD_STATEMENTS,
  PRAGMA_STATEMENTS,
  tags,
} from "../schema.js";
import { generateCourses, SEED_TAGS } from "../seed.js";
import { toBigramMatchQuery, toTrigramMatchQuery } from "../tokenize.js";
import type { BenchCaseId, BenchDriver, SearchParams, SearchRow } from "./types.js";

export class LibsqlBenchDriver implements BenchDriver {
  readonly name = "libsql" as const;
  private client: Client | null = null;
  private db: LibSQLDatabase | null = null;

  constructor(private readonly dbPath: string) {}

  async openExisting(): Promise<void> {
    await this.close();
    const client = createClient({ url: `file:${this.dbPath}` });
    this.client = client;
    this.db = drizzle(client);
    for (const pragma of PRAGMA_STATEMENTS) {
      await client.execute(pragma);
    }
  }

  async initAndSeed(rowCount: number): Promise<{ seedMs: number; dbBytes: number }> {
    await this.close();
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    for (const ext of ["", "-wal", "-shm", "-journal"]) {
      const target = `${this.dbPath}${ext}`;
      if (fs.existsSync(target)) {
        try {
          fs.rmSync(target, { force: true });
        } catch {
          // ignore if locked
        }
      }
    }

    const client = createClient({ url: `file:${this.dbPath}` });
    this.client = client;
    this.db = drizzle(client);

    for (const pragma of PRAGMA_STATEMENTS) {
      await client.execute(pragma);
    }

    await client.execute(`
      CREATE TABLE IF NOT EXISTS courses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        brand_slug TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        prefecture TEXT NOT NULL,
        price_yen INTEGER NOT NULL,
        is_online INTEGER NOT NULL,
        bigram_text TEXT NOT NULL
      );
    `);
    await client.execute(
      "CREATE INDEX IF NOT EXISTS idx_courses_pref_price_online ON courses(prefecture, price_yen, is_online);"
    );
    await client.execute(`
      CREATE TABLE IF NOT EXISTS tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL
      );
    `);
    await client.execute(`
      CREATE TABLE IF NOT EXISTS course_tags (
        course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
        tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        PRIMARY KEY (course_id, tag_id)
      );
    `);
    await client.execute(
      "CREATE INDEX IF NOT EXISTS idx_course_tags_tag_course ON course_tags(tag_id, course_id);"
    );
    for (const ddl of FTS5_DDL_STATEMENTS) {
      await client.execute(ddl);
    }

    const start = performance.now();

    const tagIdBySlug = new Map<string, number>();
    for (let i = 0; i < SEED_TAGS.length; i++) {
      const t = SEED_TAGS[i]!;
      await this.db.insert(tags).values({ slug: t.slug, name: t.name });
      tagIdBySlug.set(t.slug, i + 1);
    }

    const generated = generateCourses(rowCount);
    const BATCH = 500;
    for (let offset = 0; offset < generated.length; offset += BATCH) {
      const slice = generated.slice(offset, offset + BATCH);
      const tx = await client.transaction("write");
      try {
        for (let j = 0; j < slice.length; j++) {
          const item = slice[j]!;
          const courseId = offset + j + 1;
          await tx.execute({
            sql: `INSERT INTO courses (id, brand_slug, title, summary, prefecture, price_yen, is_online, bigram_text)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [
              courseId,
              item.brandSlug,
              item.title,
              item.summary,
              item.prefecture,
              item.priceYen,
              item.isOnline ? 1 : 0,
              item.bigramText,
            ],
          });
          for (const tagSlug of item.tagSlugs) {
            const tagId = tagIdBySlug.get(tagSlug);
            if (tagId) {
              await tx.execute({
                sql: "INSERT INTO course_tags (course_id, tag_id) VALUES (?, ?)",
                args: [courseId, tagId],
              });
            }
          }
        }
        await tx.commit();
      } catch (err) {
        await tx.rollback();
        throw err;
      }
    }

    for (const rebuild of FTS5_REBUILD_STATEMENTS) {
      await client.execute(rebuild);
    }

    await client.execute("ANALYZE;");
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE);");
    const seedMs = performance.now() - start;
    const dbBytes = fs.statSync(this.dbPath).size;
    return { seedMs, dbBytes };
  }

  async runCase(caseId: BenchCaseId, params: SearchParams): Promise<SearchRow[]> {
    if (!this.db || !this.client) throw new Error("Driver not initialized");

    switch (caseId) {
      case "app-filter": {
        const all = await this.db
          .select({
            id: courses.id,
            title: courses.title,
            summary: courses.summary,
            prefecture: courses.prefecture,
            priceYen: courses.priceYen,
          })
          .from(courses)
          .orderBy(asc(courses.id));
        const kw = params.keyword.normalize("NFKC").toLowerCase();
        const filtered: SearchRow[] = [];
        for (const row of all) {
          if (row.prefecture !== params.prefecture) continue;
          if (row.priceYen > params.maxPrice) continue;
          const hay = `${row.title}\n${row.summary}`.normalize("NFKC").toLowerCase();
          if (!hay.includes(kw)) continue;
          filtered.push({
            id: row.id,
            title: row.title,
            prefecture: row.prefecture,
            priceYen: row.priceYen,
          });
          if (filtered.length >= params.limit) break;
        }
        return filtered;
      }

      case "sql-like-full": {
        const pattern = `%${params.keyword}%`;
        return this.db
          .select({
            id: courses.id,
            title: courses.title,
            prefecture: courses.prefecture,
            priceYen: courses.priceYen,
          })
          .from(courses)
          .where(or(like(courses.title, pattern), like(courses.summary, pattern)))
          .orderBy(asc(courses.id))
          .limit(params.limit);
      }

      case "sql-like-pref": {
        const pattern = `%${params.keyword}%`;
        return this.db
          .select({
            id: courses.id,
            title: courses.title,
            prefecture: courses.prefecture,
            priceYen: courses.priceYen,
          })
          .from(courses)
          .where(
            and(
              eq(courses.prefecture, params.prefecture),
              lte(courses.priceYen, params.maxPrice),
              or(like(courses.title, pattern), like(courses.summary, pattern))
            )
          )
          .orderBy(asc(courses.id))
          .limit(params.limit);
      }

      case "join-indexed": {
        return this.db
          .select({
            id: courses.id,
            title: courses.title,
            prefecture: courses.prefecture,
            priceYen: courses.priceYen,
          })
          .from(courses)
          .innerJoin(courseTags, eq(courses.id, courseTags.courseId))
          .innerJoin(tags, eq(courseTags.tagId, tags.id))
          .where(
            and(
              eq(tags.slug, params.tagSlug),
              eq(courses.prefecture, params.prefecture),
              lte(courses.priceYen, params.maxPrice)
            )
          )
          .orderBy(asc(courses.id))
          .limit(params.limit);
      }

      case "fts5-trigram": {
        const matchQuery = toTrigramMatchQuery(params.keyword);
        if (!matchQuery) return [];
        return this.db.all<SearchRow>(sql`
          SELECT c.id, c.title, c.prefecture, c.price_yen AS priceYen
          FROM courses_fts_trigram f
          INNER JOIN courses c ON c.id = f.rowid
          WHERE courses_fts_trigram MATCH ${matchQuery}
            AND c.prefecture = ${params.prefecture}
            AND c.price_yen <= ${params.maxPrice}
          ORDER BY c.id ASC
          LIMIT ${params.limit}
        `);
      }

      case "fts5-bigram": {
        const matchQuery = toBigramMatchQuery(params.keyword);
        if (!matchQuery) return [];
        return this.db.all<SearchRow>(sql`
          SELECT c.id, c.title, c.prefecture, c.price_yen AS priceYen
          FROM courses_fts_bigram f
          INNER JOIN courses c ON c.id = f.rowid
          WHERE courses_fts_bigram MATCH ${matchQuery}
            AND c.prefecture = ${params.prefecture}
            AND c.price_yen <= ${params.maxPrice}
          ORDER BY c.id ASC
          LIMIT ${params.limit}
        `);
      }
    }
  }

  async close(): Promise<void> {
    if (this.client) {
      this.client.close();
      this.client = null;
      this.db = null;
    }
  }
}
