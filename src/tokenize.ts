/**
 * 日本語テキスト向けの 2-gram トークナイザ（SQLite FTS5 unicode61 用）
 *
 * SQLite 標準の unicode61 トークナイザは空白区切りのない日本語を単語分割できないため、
 * 登録時に文字列を 2文字 N-gram に展開し、検索時は FTS5 フレーズ検索 ("ab bc cd") へ変換します。
 */

function normalizeForNgram(input: string): string {
  return input.normalize("NFKC").toLowerCase().trim();
}

function splitRuns(normalized: string): string[] {
  return normalized.split(/[\s\u3000、。・,.;:!?()（）「」『』【】/／|｜]+/).filter(Boolean);
}

/**
 * テキストを 2-gram トークン列（半角スペース区切り）へ変換する
 */
export function toBigramText(input: string): string {
  const runs = splitRuns(normalizeForNgram(input));
  const tokens: string[] = [];

  for (const run of runs) {
    if (run.length === 1) {
      tokens.push(run);
      continue;
    }
    for (let i = 0; i <= run.length - 2; i++) {
      tokens.push(run.slice(i, i + 2));
    }
  }

  return tokens.join(" ");
}

/**
 * 検索クエリを FTS5 MATCH 用の 2-gram フレーズ式へ変換する
 * 例: "生成AI 東京" -> '"生成 成a ai" AND "東京"'
 */
export function toBigramMatchQuery(query: string): string {
  const runs = splitRuns(normalizeForNgram(query));
  if (runs.length === 0) return "";

  const clauses: string[] = [];
  for (const run of runs) {
    if (run.length === 1) {
      clauses.push(`"${run.replace(/"/g, '""')}"`);
      continue;
    }
    const bigrams: string[] = [];
    for (let i = 0; i <= run.length - 2; i++) {
      bigrams.push(run.slice(i, i + 2).replace(/"/g, '""'));
    }
    clauses.push(`"${bigrams.join(" ")}"`);
  }

  return clauses.join(" AND ");
}

/**
 * FTS5 trigram トークナイザ向けの安全なフレーズクエリへ変換する
 */
export function toTrigramMatchQuery(query: string): string {
  const runs = splitRuns(normalizeForNgram(query));
  if (runs.length === 0) return "";
  return runs
    .map((r) => `"${r.replace(/"/g, '""')}"`)
    .join(" AND ");
}
