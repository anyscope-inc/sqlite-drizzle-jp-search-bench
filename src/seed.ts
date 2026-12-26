import { toBigramText } from "./tokenize.js";

export type SeedTag = {
  slug: string;
  name: string;
};

export type GeneratedCourseRow = {
  brandSlug: string;
  title: string;
  summary: string;
  prefecture: string;
  priceYen: number;
  isOnline: boolean;
  bigramText: string;
  tagSlugs: string[];
};

export const SEED_TAGS: SeedTag[] = [
  { slug: "python", name: "Python" },
  { slug: "typescript", name: "TypeScript" },
  { slug: "sql", name: "SQL" },
  { slug: "generative-ai", name: "生成AI" },
  { slug: "react", name: "React" },
  { slug: "nextjs", name: "Next.js" },
  { slug: "aws", name: "AWS" },
  { slug: "excel", name: "Excel" },
  { slug: "docker", name: "Docker" },
  { slug: "security", name: "セキュリティ" },
  { slug: "data-analysis", name: "データ分析" },
  { slug: "web-design", name: "Webデザイン" },
];

const BRAND_SLUGS = [
  "tech-academy",
  "code-camp",
  "runteq",
  "samurai",
  "dmm-webcamp",
  "internet-academy",
  "win-school",
  "hello-pc",
  "daily-trial",
  "aidemy",
] as const;

const PREFECTURES = [
  "東京都",
  "神奈川県",
  "大阪府",
  "愛知県",
  "福岡県",
  "埼玉県",
  "千葉県",
  "北海道",
  "京都府",
  "兵庫県",
  "宮城県",
  "広島県",
] as const;

const TOPICS = [
  { label: "生成AIアプリ開発", tags: ["generative-ai", "python", "sql"] },
  { label: "SQLデータベース設計とチューニング", tags: ["sql", "data-analysis"] },
  { label: "TypeScript×Next.js実践", tags: ["typescript", "react", "nextjs"] },
  { label: "Pythonデータ分析・自動化", tags: ["python", "data-analysis", "excel"] },
  { label: "AWSクラウドインフラ構築", tags: ["aws", "docker", "security"] },
  { label: "Webデザイン・UI制作", tags: ["web-design", "react"] },
  { label: "セキュリティ診断・DevSecOps", tags: ["security", "docker", "aws"] },
  { label: "業務効率化Excel・SQL連携", tags: ["excel", "sql"] },
] as const;

const LEVELS = [
  "未経験向け入門",
  "転職特化マスター",
  "副業・フリーランス実践",
  "法人リスキリング",
  "短期集中ブートキャンプ",
] as const;

const FEATURES = [
  "現役エンジニアのコードレビュー付きでポートフォリオ制作まで一貫対応します。",
  "SQLiteやPostgreSQLを用いた検索最適化と実務レベルのスキーマ設計を学びます。",
  "オンライン完結と通学個別指導を併用でき、働きながら無理なく継続できます。",
  "チャット質問対応と模擬面接・書類添削のキャリア支援がセットになっています。",
  "生成AIツールの業務活用とテスト自動化を取り入れたモダン開発カリキュラムです。",
] as const;

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(arr: readonly T[], rng: () => number): T {
  const idx = Math.floor(rng() * arr.length);
  return arr[idx] ?? arr[0]!;
}

/**
 * 指定件数の再現可能な日本語コースデータを生成する
 */
export function generateCourses(count: number, seed = 20261226): GeneratedCourseRow[] {
  const rng = createRng(seed);
  const rows: GeneratedCourseRow[] = new Array(count);

  for (let i = 0; i < count; i++) {
    const topic = pick(TOPICS, rng);
    const level = pick(LEVELS, rng);
    const pref = pick(PREFECTURES, rng);
    const brandSlug = pick(BRAND_SLUGS, rng);
    const feature1 = pick(FEATURES, rng);
    const feature2 = pick(FEATURES, rng);
    const priceYen = (Math.floor(rng() * 60) + 5) * 10000;
    const isOnline = rng() < 0.72;

    const isRareTuneMatch =
      i === 200 || i === 600 || (i >= 5000 && i % 6000 === 5500);
    const isRareTwoCharMatch =
      i === 300 || i === 700 || (i >= 5000 && i % 6000 === 5600);

    const effectivePref =
      isRareTuneMatch || isRareTwoCharMatch ? "東京都" : pref;
    const effectivePrice =
      isRareTuneMatch || isRareTwoCharMatch ? 240000 : priceYen;
    const rareSuffix = isRareTuneMatch
      ? " 実務向けのSQLite本番チューニング演習を含みます。"
      : isRareTwoCharMatch
        ? " 先端の量子アルゴリズム入門演習を含みます。"
        : "";

    const title = `${topic.label}（${level}）#${i + 1}`;
    const summary = `${effectivePref}対応の${topic.label}コース。${feature1}${feature2}${rareSuffix}`;
    const extraTag = pick(SEED_TAGS, rng).slug;
    const tagSlugs = Array.from(new Set([...topic.tags, extraTag]));

    rows[i] = {
      brandSlug,
      title,
      summary,
      prefecture: effectivePref,
      priceYen: effectivePrice,
      isOnline,
      bigramText: toBigramText(`${title} ${summary}`),
      tagSlugs,
    };
  }

  return rows;
}
