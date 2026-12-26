import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { BetterSqliteBenchDriver } from "./drivers/better-sqlite3.js";
import { LibsqlBenchDriver } from "./drivers/libsql.js";
import type {
  BenchCaseId,
  BenchDriver,
  DriverName,
  SearchParams,
  SearchRow,
} from "./drivers/types.js";

type CaseMeasurement = {
  driver: DriverName;
  rowCount: number;
  caseId: BenchCaseId;
  queryLabel: string;
  keyword: string;
  status: "ok" | "error";
  note?: string;
  hitCount: number;
  avgMs: number | null;
  medianMs: number | null;
  p95Ms: number | null;
  heapDeltaMb: number | null;
  rssDeltaMb: number | null;
  rssMb: number | null;
};

type ScaleSummary = {
  driver: DriverName;
  rowCount: number;
  seedMs: number;
  dbSizeMb: number;
};

const QUERY_3PLUS: SearchParams = {
  keyword: "本番チューニング",
  prefecture: "東京都",
  maxPrice: 300000,
  tagSlug: "sql",
  limit: 20,
};

const QUERY_2CHAR: SearchParams = {
  keyword: "量子",
  prefecture: "東京都",
  maxPrice: 300000,
  tagSlug: "sql",
  limit: 20,
};

function parseListArg(prefix: string): string[] | null {
  const arg = process.argv.find((a) => a.startsWith(prefix));
  if (!arg) return null;
  return arg
    .slice(prefix.length)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseNumberArg(prefix: string, fallback: number): number {
  const arg = process.argv.find((a) => a.startsWith(prefix));
  if (!arg) return fallback;
  const n = Number(arg.slice(prefix.length));
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : fallback;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx] ?? 0;
}

function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
    : (sorted[mid] ?? 0);
}

function round(n: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

async function cleanupDbFiles(dbPath: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    let busy = false;
    for (const ext of ["", "-wal", "-shm", "-journal"]) {
      const target = `${dbPath}${ext}`;
      if (!fs.existsSync(target)) continue;
      try {
        fs.rmSync(target, { force: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "EBUSY") {
          busy = true;
        }
      }
    }
    if (!busy) return;
    await new Promise((r) => setTimeout(r, 50));
  }
}

function createDriver(name: DriverName, dbPath: string): BenchDriver {
  return name === "libsql"
    ? new LibsqlBenchDriver(dbPath)
    : new BetterSqliteBenchDriver(dbPath);
}

async function measureCase(
  driver: BenchDriver,
  rowCount: number,
  caseId: BenchCaseId,
  queryLabel: string,
  params: SearchParams,
  runs: number
): Promise<{ measurement: CaseMeasurement; sampleIds: number[] }> {
  for (let w = 0; w < 2; w++) {
    await driver.runCase(caseId, params);
  }

  const durations: number[] = [];
  let maxHeapDeltaBytes = 0;
  const rssStartBytes = process.memoryUsage().rss;
  let peakRssBytes = rssStartBytes;
  let lastRows: SearchRow[] = [];

  for (let i = 0; i < runs; i++) {
    const heapBefore = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    const rows = await driver.runCase(caseId, params);
    const elapsed = performance.now() - t0;
    const memAfter = process.memoryUsage();

    durations.push(elapsed);
    maxHeapDeltaBytes = Math.max(
      maxHeapDeltaBytes,
      Math.max(0, memAfter.heapUsed - heapBefore)
    );
    peakRssBytes = Math.max(peakRssBytes, memAfter.rss);
    lastRows = rows;
  }

  const sorted = [...durations].sort((a, b) => a - b);
  const avg = durations.reduce((acc, v) => acc + v, 0) / durations.length;

  return {
    measurement: {
      driver: driver.name,
      rowCount,
      caseId,
      queryLabel,
      keyword: params.keyword,
      status: "ok",
      hitCount: lastRows.length,
      avgMs: round(avg, 3),
      medianMs: round(median(sorted), 3),
      p95Ms: round(percentile(sorted, 95), 3),
      heapDeltaMb: round(maxHeapDeltaBytes / (1024 * 1024), 2),
      rssDeltaMb: round(Math.max(0, peakRssBytes - rssStartBytes) / (1024 * 1024), 2),
      rssMb: round(peakRssBytes / (1024 * 1024), 1),
    },
    sampleIds: lastRows.map((r) => r.id),
  };
}

function measureAppFilterIsolated(
  driverName: DriverName,
  dbPath: string,
  rowCount: number,
  params: SearchParams,
  runs: number
): { measurement: CaseMeasurement; sampleIds: number[] } {
  const tsxCli = path.resolve("node_modules/tsx/dist/cli.mjs");
  const workerPath = path.resolve("src/run-app-filter.ts");
  const res = spawnSync(
    process.execPath,
    [tsxCli, workerPath, driverName, dbPath, String(runs), JSON.stringify(params)],
    { encoding: "utf8" }
  );

  if (res.status !== 0 || !res.stdout.trim()) {
    const codeHex =
      typeof res.status === "number"
        ? `0x${(res.status >>> 0).toString(16).toUpperCase()}`
        : String(res.signal ?? "unknown");
    return {
      measurement: {
        driver: driverName,
        rowCount,
        caseId: "app-filter",
        queryLabel: "3+文字キーワード",
        keyword: params.keyword,
        status: "error",
        note: `native crash (${codeHex})`,
        hitCount: 0,
        avgMs: null,
        medianMs: null,
        p95Ms: null,
        heapDeltaMb: null,
        rssDeltaMb: null,
        rssMb: null,
      },
      sampleIds: [],
    };
  }

  const parsed = JSON.parse(res.stdout) as {
    hitCount: number;
    avgMs: number;
    medianMs: number;
    p95Ms: number;
    heapDeltaMb: number;
    rssDeltaMb: number;
    rssMb: number;
    sampleIds: number[];
  };

  return {
    measurement: {
      driver: driverName,
      rowCount,
      caseId: "app-filter",
      queryLabel: "3+文字キーワード",
      keyword: params.keyword,
      status: "ok",
      hitCount: parsed.hitCount,
      avgMs: parsed.avgMs,
      medianMs: parsed.medianMs,
      p95Ms: parsed.p95Ms,
      heapDeltaMb: parsed.heapDeltaMb,
      rssDeltaMb: parsed.rssDeltaMb,
      rssMb: parsed.rssMb,
    },
    sampleIds: parsed.sampleIds,
  };
}

function fmtMs(v: number | null, fallback = "-"): string {
  return v === null ? fallback : `${v} ms`;
}

function fmtMb(v: number | null): string {
  return v === null ? "-" : `${v} MB`;
}

async function main() {
  const sizes = (parseListArg("--sizes=") ?? ["1000", "10000", "100000"]).map((s) =>
    Number(s)
  );
  const runs = parseNumberArg("--runs=", 10);
  const driverNames = (parseListArg("--drivers=") ?? [
    "libsql",
    "better-sqlite3",
  ]) as DriverName[];

  const scaleSummaries: ScaleSummary[] = [];
  const results3Plus: CaseMeasurement[] = [];
  const results2Char: CaseMeasurement[] = [];

  const sqlCases: BenchCaseId[] = [
    "sql-like-full",
    "sql-like-pref",
    "join-indexed",
    "fts5-trigram",
    "fts5-bigram",
  ];
  const twoCharCases: BenchCaseId[] = ["sql-like-pref", "fts5-trigram", "fts5-bigram"];

  const runId = Date.now();
  for (const rowCount of sizes) {
    for (const driverName of driverNames) {
      const dbPath = path.resolve(
        "data",
        `bench-${driverName}-${rowCount}-${runId}.db`
      );
      const driver = createDriver(driverName, dbPath);

      try {
        console.error(`[seed] ${driverName} rows=${rowCount} ...`);
        const { seedMs, dbBytes } = await driver.initAndSeed(rowCount);
        scaleSummaries.push({
          driver: driverName,
          rowCount,
          seedMs: round(seedMs, 1),
          dbSizeMb: round(dbBytes / (1024 * 1024), 2),
        });

        const idsByCase = new Map<BenchCaseId, number[]>();
        for (const caseId of sqlCases) {
          console.error(`[bench] ${driverName} rows=${rowCount} case=${caseId} ...`);
          const { measurement, sampleIds } = await measureCase(
            driver,
            rowCount,
            caseId,
            "3+文字キーワード",
            QUERY_3PLUS,
            runs
          );
          results3Plus.push(measurement);
          idsByCase.set(caseId, sampleIds);
        }

        const expected = idsByCase.get("sql-like-pref") ?? [];
        for (const k of ["sql-like-full", "fts5-trigram", "fts5-bigram"] as const) {
          const actual = idsByCase.get(k) ?? [];
          if (JSON.stringify(actual) !== JSON.stringify(expected)) {
            throw new Error(
              `Result mismatch for ${driverName} (${rowCount} rows) case=${k}: expected=${expected.join(",")} actual=${actual.join(",")}`
            );
          }
        }

        const twoCharIds = new Map<BenchCaseId, number[]>();
        for (const caseId of twoCharCases) {
          const { measurement, sampleIds } = await measureCase(
            driver,
            rowCount,
            caseId,
            "2文字キーワード",
            QUERY_2CHAR,
            runs
          );
          results2Char.push(measurement);
          twoCharIds.set(caseId, sampleIds);
        }

        if (
          JSON.stringify(twoCharIds.get("fts5-bigram")) !==
          JSON.stringify(twoCharIds.get("sql-like-pref"))
        ) {
          throw new Error(
            `2-char bigram mismatch for ${driverName} (${rowCount} rows)`
          );
        }

        // app-filter は別プロセスで隔離計測（メモリ分離＋10万件一括取得クラッシュ検知）
        await driver.close();
        console.error(`[bench] ${driverName} rows=${rowCount} case=app-filter (isolated) ...`);
        const appRes = measureAppFilterIsolated(
          driverName,
          dbPath,
          rowCount,
          QUERY_3PLUS,
          runs
        );
        results3Plus.push(appRes.measurement);
        if (
          appRes.measurement.status === "ok" &&
          JSON.stringify(appRes.sampleIds) !== JSON.stringify(expected)
        ) {
          throw new Error(`app-filter mismatch for ${driverName} (${rowCount} rows)`);
        }
      } finally {
        await driver.close();
        await cleanupDbFiles(dbPath);
      }
    }
  }

  console.log(`\n### DB Seed & Size (${runs} runs/case, Node ${process.version})\n`);
  console.log("| Driver | Rows | Seed Time | DB Size |");
  console.log("| --- | ---: | ---: | ---: |");
  for (const s of scaleSummaries) {
    console.log(
      `| \`${s.driver}\` | ${s.rowCount.toLocaleString()} | ${s.seedMs} ms | ${s.dbSizeMb} MB |`
    );
  }

  console.log(`\n### 日本語キーワード検索 + 構造化条件（"${QUERY_3PLUS.keyword}" / ${QUERY_3PLUS.prefecture} / <=${QUERY_3PLUS.maxPrice.toLocaleString()}円）\n`);
  console.log("| Driver | Rows | Pattern | Hits | Avg | Median | P95 | Heap Delta | RSS Delta | Peak RSS |");
  console.log("| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const r of results3Plus) {
    const avgCell = r.status === "ok" ? fmtMs(r.avgMs) : (r.note ?? "error");
    console.log(
      `| \`${r.driver}\` | ${r.rowCount.toLocaleString()} | \`${r.caseId}\` | ${
        r.status === "ok" ? r.hitCount : "-"
      } | ${avgCell} | ${fmtMs(r.medianMs)} | ${fmtMs(r.p95Ms)} | ${fmtMb(
        r.heapDeltaMb
      )} | ${fmtMb(r.rssDeltaMb)} | ${fmtMb(r.rssMb)} |`
    );
  }

  console.log(`\n### 2文字日本語キーワード比較（"${QUERY_2CHAR.keyword}" / trigram の取りこぼし vs 2-gram）\n`);
  console.log("| Driver | Rows | Pattern | Hits | Avg | Median | P95 |");
  console.log("| --- | ---: | --- | ---: | ---: | ---: | ---: |");
  for (const r of results2Char) {
    console.log(
      `| \`${r.driver}\` | ${r.rowCount.toLocaleString()} | \`${r.caseId}\` | ${r.hitCount} | ${fmtMs(r.avgMs)} | ${fmtMs(r.medianMs)} | ${fmtMs(r.p95Ms)} |`
    );
  }

  if (!process.argv.includes("--no-save")) {
    const outPath = path.resolve("bench-results.json");
    fs.writeFileSync(
      outPath,
      JSON.stringify(
        {
          measuredAt: new Date().toISOString(),
          nodeVersion: process.version,
          platform: `${process.platform}/${process.arch}`,
          runsPerCase: runs,
          sizes,
          scaleSummaries,
          results3Plus,
          results2Char,
        },
        null,
        2
      ) + "\n",
      "utf8"
    );
    console.log(`\nSaved: ${outPath}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
