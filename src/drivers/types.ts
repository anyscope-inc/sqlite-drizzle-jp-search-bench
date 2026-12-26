export type DriverName = "libsql" | "better-sqlite3";

export type SearchRow = {
  id: number;
  title: string;
  prefecture: string;
  priceYen: number;
};

export type SearchParams = {
  keyword: string;
  prefecture: string;
  maxPrice: number;
  tagSlug: string;
  limit: number;
};

export type BenchCaseId =
  | "sql-like-full"
  | "sql-like-pref"
  | "join-indexed"
  | "fts5-trigram"
  | "fts5-bigram"
  | "app-filter";

export interface BenchDriver {
  readonly name: DriverName;
  initAndSeed(rowCount: number): Promise<{ seedMs: number; dbBytes: number }>;
  openExisting(): Promise<void>;
  runCase(caseId: BenchCaseId, params: SearchParams): Promise<SearchRow[]>;
  close(): Promise<void>;
}
