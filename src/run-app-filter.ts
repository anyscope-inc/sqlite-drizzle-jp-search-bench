import { performance } from "node:perf_hooks";
import { BetterSqliteBenchDriver } from "./drivers/better-sqlite3.js";
import { LibsqlBenchDriver } from "./drivers/libsql.js";
import type { DriverName, SearchParams, SearchRow } from "./drivers/types.js";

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

async function main() {
  const driverName = process.argv[2] as DriverName;
  const dbPath = process.argv[3]!;
  const runs = Number(process.argv[4] ?? 10);
  const params = JSON.parse(process.argv[5]!) as SearchParams;

  const driver =
    driverName === "libsql"
      ? new LibsqlBenchDriver(dbPath)
      : new BetterSqliteBenchDriver(dbPath);

  try {
    await driver.openExisting();

    for (let w = 0; w < 2; w++) {
      await driver.runCase("app-filter", params);
    }

    const durations: number[] = [];
    let maxHeapDeltaBytes = 0;
    const rssStartBytes = process.memoryUsage().rss;
    let peakRssBytes = rssStartBytes;
    let lastRows: SearchRow[] = [];

    for (let i = 0; i < runs; i++) {
      const heapBefore = process.memoryUsage().heapUsed;
      const t0 = performance.now();
      const rows = await driver.runCase("app-filter", params);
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

    process.stdout.write(
      JSON.stringify({
        ok: true,
        hitCount: lastRows.length,
        avgMs: round(avg, 3),
        medianMs: round(median(sorted), 3),
        p95Ms: round(percentile(sorted, 95), 3),
        heapDeltaMb: round(maxHeapDeltaBytes / (1024 * 1024), 2),
        rssDeltaMb: round(Math.max(0, peakRssBytes - rssStartBytes) / (1024 * 1024), 2),
        rssMb: round(peakRssBytes / (1024 * 1024), 1),
        sampleIds: lastRows.map((r) => r.id),
      })
    );
  } finally {
    await driver.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
