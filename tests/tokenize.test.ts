import assert from "node:assert/strict";
import test from "node:test";
import { toBigramMatchQuery, toBigramText, toTrigramMatchQuery } from "../src/tokenize.js";
import { generateCourses } from "../src/seed.js";

test("toBigramText expands Japanese and ASCII words into 2-grams", () => {
  const tokens = toBigramText("東京で学ぶ生成AI");
  assert.equal(tokens, "東京 京で で学 学ぶ ぶ生 生成 成a ai");
});

test("toBigramMatchQuery produces phrase AND queries for multi-word search", () => {
  assert.equal(toBigramMatchQuery("生成AI 東京"), '"生成 成a ai" AND "東京"');
  assert.equal(toBigramMatchQuery("転職"), '"転職"');
});

test("toTrigramMatchQuery wraps terms in double quotes joined by AND", () => {
  assert.equal(
    toTrigramMatchQuery("チューニング 東京"),
    '"チューニング" AND "東京"'
  );
});

test("generateCourses is deterministic for identical seed and count", () => {
  const a = generateCourses(20);
  const b = generateCourses(20);
  assert.deepEqual(a, b);
  assert.equal(a.length, 20);
});
