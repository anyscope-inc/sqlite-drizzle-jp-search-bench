# sqlite-drizzle-jp-search-bench

**SQLite（`@libsql/client` / `better-sqlite3`）＋ Drizzle ORM** を用いて、日本語データセット **1,000 / 10,000 / 100,000 件** に対する検索実装パターンごとの **クエリ速度（Avg / Median / P95）・メモリ消費（Heap / RSS）・DBサイズ・検索精度** をローカルで再現計測できるベンチマークリポジトリです。

## 比較する6つの検索パターン

| パターン | 実装内容 | 特徴 / 落とし穴 |
| --- | --- | --- |
| **1. `app-filter`（Bad）** | Drizzle で全件取得し、Node.js（JS）側で `.includes()` フィルタ | 10万件で **Heap +70〜98 MB / RSS +176〜182 MB・応答 0.55〜1.47秒** に膨張 |
| **2. `sql-like-full`（Bad）** | `WHERE title LIKE '%語%' OR summary LIKE '%語%'`（テキスト条件のみ） | インデックスが効かず **全表スキャン O(N)**（10万件で 172〜296 ms） |
| **3. `sql-like-pref`（Mid）** | 複合インデックス（`prefecture, price_yen`）絞り込み＋`LIKE` | 都道府県等で絞れる場合は全表スキャン回避で数msに短縮可能 |
| **4. `join-indexed`（Mid）** | `courses × course_tags × tags` の正規化 JOIN（複合Index + `ANALYZE`） | 構造化タグ検索は10万件でも 2〜5 ms（ただし `ANALYZE` / Index順が重要） |
| **5. `fts5-trigram`（Good①）** | SQLite 標準 FTS5（`tokenize='trigram'`）＋構造化条件 | 外部拡張不要で10万件でも **0.88〜1.36 ms**。**ただし2文字以下の日本語が0件になる** |
| **6. `fts5-bigram`（Good②）** | 登録時に2文字 N-gram 展開＋FTS5（`unicode61` フレーズ検索） | **2文字日本語（例：`量子`・`AI`）も漏れなく 0.22〜2.55 ms で高速検索** |

## クイックスタート（再現手順）

```bash
npm install
npm run bench
```

規模や回数を絞って素早く確認したい場合：

```bash
npm run bench:quick   # 1,000 / 10,000件（各10回）
npm run ci            # typecheck + test + 1,000件スモークベンチ
```

## 実測ベンチマーク結果

`npm run bench` の実測値（Windows x64 / Node.js `v22.17.1` / `@libsql/client@0.18.0` / `better-sqlite3@11.8.1` / `drizzle-orm@0.38.0`、各ケース10回計測・ウォームアップ2回）：

### 1. シード時間とDBファイルサイズ

| Driver | Rows | Seed Time | DB Size |
| --- | ---: | ---: | ---: |
| `libsql` | 1,000 | 319.1 ms | 2.37 MB |
| `better-sqlite3` | 1,000 | 99.0 ms | 2.39 MB |
| `libsql` | 10,000 | 4,121.4 ms | 23.04 MB |
| `better-sqlite3` | 10,000 | 942.0 ms | 23.06 MB |
| `libsql` | 100,000 | 50,744.1 ms | 231.96 MB |
| `better-sqlite3` | 100,000 | 12,197.9 ms | 231.96 MB |

### 2. 日本語キーワード検索（`"本番チューニング"` / 東京都 / 30万円以下 / 上限20件）

| Driver | Rows | Pattern | Hits | Avg | Median | P95 | Heap Delta | RSS Delta |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `libsql` | 1,000 | `app-filter` | 2 | 11.684 ms | 10.836 ms | 14.623 ms | 2.48 MB | 6.33 MB |
| `libsql` | 1,000 | `sql-like-full` | 2 | 1.986 ms | 1.988 ms | 2.174 ms | 0.09 MB | 0.04 MB |
| `libsql` | 1,000 | `sql-like-pref` | 2 | 0.543 ms | 0.451 ms | 1.339 ms | 0.09 MB | 0.20 MB |
| `libsql` | 1,000 | `join-indexed` | 16 | 0.615 ms | 0.555 ms | 1.054 ms | 0.15 MB | 0.02 MB |
| `libsql` | 1,000 | `fts5-trigram` | 2 | 0.490 ms | 0.421 ms | 0.868 ms | 0.03 MB | 0.00 MB |
| `libsql` | 1,000 | `fts5-bigram` | 2 | **0.359 ms** | 0.354 ms | 0.503 ms | 0.03 MB | 0.46 MB |
| `better-sqlite3` | 1,000 | `app-filter` | 2 | 4.022 ms | 3.873 ms | 4.972 ms | 1.24 MB | 2.03 MB |
| `better-sqlite3` | 1,000 | `sql-like-full` | 2 | 0.791 ms | 0.726 ms | 1.126 ms | 0.05 MB | 0.02 MB |
| `better-sqlite3` | 1,000 | `sql-like-pref` | 2 | 0.212 ms | 0.198 ms | 0.337 ms | 0.07 MB | 0.02 MB |
| `better-sqlite3` | 1,000 | `join-indexed` | 16 | 0.310 ms | 0.311 ms | 0.351 ms | 0.10 MB | 0.01 MB |
| `better-sqlite3` | 1,000 | `fts5-trigram` | 2 | **0.208 ms** | 0.181 ms | 0.337 ms | 0.01 MB | 0.18 MB |
| `better-sqlite3` | 1,000 | `fts5-bigram` | 2 | 0.250 ms | 0.195 ms | 0.601 ms | 0.02 MB | 0.18 MB |
| `libsql` | 10,000 | `app-filter` | 3 | 114.943 ms | 108.779 ms | 137.821 ms | 9.91 MB | 45.68 MB |
| `libsql` | 10,000 | `sql-like-full` | 3 | 15.360 ms | 15.288 ms | 16.259 ms | 0.05 MB | 0.00 MB |
| `libsql` | 10,000 | `sql-like-pref` | 3 | 1.139 ms | 1.112 ms | 1.481 ms | 0.06 MB | 0.01 MB |
| `libsql` | 10,000 | `join-indexed` | 20 | 1.529 ms | 0.987 ms | 6.611 ms | 0.13 MB | 1.66 MB |
| `libsql` | 10,000 | `fts5-trigram` | 3 | 0.545 ms | 0.547 ms | 0.701 ms | 0.02 MB | 0.00 MB |
| `libsql` | 10,000 | `fts5-bigram` | 3 | **0.478 ms** | 0.474 ms | 0.515 ms | 0.02 MB | 0.00 MB |
| `better-sqlite3` | 10,000 | `app-filter` | 3 | 36.063 ms | 35.402 ms | 39.035 ms | 2.59 MB | 8.59 MB |
| `better-sqlite3` | 10,000 | `sql-like-full` | 3 | 7.682 ms | 7.300 ms | 10.127 ms | 0.04 MB | 0.00 MB |
| `better-sqlite3` | 10,000 | `sql-like-pref` | 3 | 0.521 ms | 0.475 ms | 0.748 ms | 0.05 MB | 0.00 MB |
| `better-sqlite3` | 10,000 | `join-indexed` | 20 | 0.566 ms | 0.557 ms | 0.650 ms | 0.10 MB | 0.84 MB |
| `better-sqlite3` | 10,000 | `fts5-trigram` | 3 | 0.552 ms | 0.540 ms | 0.627 ms | 0.01 MB | 0.00 MB |
| `better-sqlite3` | 10,000 | `fts5-bigram` | 3 | **0.455 ms** | 0.441 ms | 0.543 ms | 0.01 MB | 0.00 MB |
| `libsql` | 100,000 | `app-filter` | 18 | 1473.300 ms | 1416.449 ms | 1726.816 ms | 97.95 MB | 182.38 MB |
| `libsql` | 100,000 | `sql-like-full` | 18 | 296.275 ms | 263.051 ms | 436.207 ms | 0.10 MB | 0.00 MB |
| `libsql` | 100,000 | `sql-like-pref` | 18 | 9.748 ms | 9.652 ms | 10.426 ms | 0.11 MB | 1.96 MB |
| `libsql` | 100,000 | `join-indexed` | 20 | 4.929 ms | 4.642 ms | 6.912 ms | 0.11 MB | 0.00 MB |
| `libsql` | 100,000 | `fts5-trigram` | 18 | **1.358 ms** | 1.337 ms | 1.560 ms | 0.04 MB | 0.00 MB |
| `libsql` | 100,000 | `fts5-bigram` | 18 | 2.546 ms | 2.604 ms | 2.786 ms | 0.04 MB | 0.00 MB |
| `better-sqlite3` | 100,000 | `app-filter` | 18 | 554.100 ms | 534.824 ms | 672.712 ms | 70.21 MB | 176.08 MB |
| `better-sqlite3` | 100,000 | `sql-like-full` | 18 | 172.113 ms | 171.795 ms | 174.230 ms | 0.07 MB | 0.92 MB |
| `better-sqlite3` | 100,000 | `sql-like-pref` | 18 | 4.850 ms | 4.816 ms | 5.020 ms | 0.06 MB | 0.02 MB |
| `better-sqlite3` | 100,000 | `join-indexed` | 20 | 2.154 ms | 2.143 ms | 2.312 ms | 0.08 MB | 0.01 MB |
| `better-sqlite3` | 100,000 | `fts5-trigram` | 18 | **0.879 ms** | 0.854 ms | 1.040 ms | 0.01 MB | 0.00 MB |
| `better-sqlite3` | 100,000 | `fts5-bigram` | 18 | 1.304 ms | 1.267 ms | 1.489 ms | 0.01 MB | 0.03 MB |

### 3. 2文字日本語キーワード比較（`"量子"` / `trigram` の取りこぼし vs `2-gram`）

| Driver | Rows | Pattern | Hits | Avg | Median | P95 |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| `libsql` | 100,000 | `sql-like-pref` | 18 | 12.497 ms | 12.610 ms | 14.336 ms |
| `libsql` | 100,000 | `fts5-trigram` | **0** | 0.182 ms | 0.151 ms | 0.306 ms |
| `libsql` | 100,000 | `fts5-bigram` | **18** | **0.400 ms** | 0.378 ms | 0.474 ms |
| `better-sqlite3` | 100,000 | `sql-like-pref` | 18 | 4.980 ms | 4.835 ms | 5.590 ms |
| `better-sqlite3` | 100,000 | `fts5-trigram` | **0** | 0.076 ms | 0.068 ms | 0.124 ms |
| `better-sqlite3` | 100,000 | `fts5-bigram` | **18** | **0.223 ms** | 0.197 ms | 0.371 ms |

## SQLite を本番運用・設計するときの判断基準

1. **アプリ側での全件ロード＋JSフィルタ（`app-filter`）は規模が小さくても避ける**
   1万件でも `libsql` で `115 ms`・RSS `+45 MB`、10万件では **`1,473 ms`・RSS `+182 MB`** となり、同時アクセスが増えると即メモリ圧迫・タイムアウトの原因になります（さらに `@libsql/client@0.14.0` 以前の Windows 環境では 10万件一括取得でネイティブクラッシュも確認されたため、最新版の維持と `LIMIT` / SQL 側絞り込みが必須です）。
2. **`LIKE '%語%'` は「選択性の高い Index 条件」と併用できるかで寿命が変わる**
   テキスト条件だけの `sql-like-full` は 10万件で `172〜296 ms` まで劣化しますが、都道府県や価格帯などカーディナリティのある複合インデックス（`idx_courses_pref_price_online`）で先に母集団を絞れる `sql-like-pref` なら `5〜10 ms` 程度に収まります。1万件未満の小規模サイトで検索頻度が低いなら `LIKE` でも十分実用的です。
3. **`JOIN` 性能は複合インデックスの列順と `ANALYZE` に強く依存する**
   `courses` × `course_tags` × `tags` の JOIN では、複合インデックスの列順（等値条件 `prefecture` → 範囲条件 `price_yen`）と `ANALYZE;` による統計情報更新を行わないと、SQLite が中間 3.5万行をスキャンして `USE TEMP B-TREE FOR ORDER BY` に陥り 20倍以上遅くなるケースがあります。
4. **日本語の全文検索は `FTS5 (trigram)` 単体ではなく `2-gram` 対策まで設計する**
   SQLite 標準の `fts5 (tokenize='trigram')` は 3文字以上の日本語検索で **10万件でも 0.88〜1.36 ms（`app-filter` 比 630〜1,085倍高速）** を出せますが、`AI`・`東京`・`量子` など **2文字キーワードが 0件** になります。実務では本リポジトリの `fts5-bigram` のように登録時に 2-gram 分かち書きした列を `unicode61` へ格納するか、2文字以下のみ `LIKE` にフォールバックする設計が安全です。

## 関連リソース（Anycode）

このリポジトリは、プログラミング・AI開発ポータル [Anycode（エニーコード）](https://anycode.biz/) のデータベース設計・検索最適化検証をもとに公開しています。

- [SQL学習ロードマップ｜未経験からデータ抽出・テーブル設計・実務分析レベルまでの勉強法](https://anycode.biz/roadmap/sql)
- [SQLite とは｜特徴・メリット・使いどころ](https://anycode.biz/glossary/sqlite)
- [SQL とは｜基本文法とデータベース操作の基礎](https://anycode.biz/glossary/sql)
