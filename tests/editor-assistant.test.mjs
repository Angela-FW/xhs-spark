// node --experimental-strip-types --test tests/editor-assistant.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { inferTarget, parseTitles, replaceRange, textSimilarity } from "../src/lib/editor-assistant.ts";

test("only replaces the selected occurrence, preserving whitespace and emoji", () => {
  const body = "💡第一句\n\n重复内容\n重复内容\n";
  const start = body.lastIndexOf("重复内容");
  const range = { start, end: start + 4 };
  assert.equal(replaceRange(body, range, "新内容"), "💡第一句\n\n重复内容\n新内容\n");
  assert.equal(replaceRange(body, null, "全篇"), "全篇");
  assert.throws(() => replaceRange("短文", range, "过期建议"));
});

test("title proposals exclude duplicates, overlong titles and list markers", () => {
  assert.deepEqual(parseTitles("1. 标题甲\n2、标题乙\n标题甲\n" + "超".repeat(21)), ["标题甲", "标题乙"]);
  assert.equal(parseTitles("甲\n乙\n丙\n丁\n戊\n己").length, 5);
  assert.deepEqual(parseTitles("「带引号的标题」\n标题1：前缀标题"), ["带引号的标题", "前缀标题"]);
});

test("similarity flags an unchanged rewrite but not a real one", () => {
  const body = "今天又投了三份简历。\n\n晚上去江边走了一圈。";
  assert.ok(textSimilarity(body, "今天又投了三份简历。\n晚上去江边走了一圈") >= 0.99);
  assert.ok(textSimilarity(body, "三份简历投出去以后，我去江边吹了会儿风。") < 0.9);
});

test("routes requests by the requested output, not the reference material", () => {
  assert.equal(inferTarget("参考正文生成封面", "body"), "cover");
  assert.equal(inferTarget("根据标题写一篇正文", "titles"), "body");
  assert.equal(inferTarget("给我五个标题", "body"), "titles");
  assert.equal(inferTarget("换一组标签", "body"), "tags");
  assert.equal(inferTarget("再精简一点", "titles"), "titles");
});
