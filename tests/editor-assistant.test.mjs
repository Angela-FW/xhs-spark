// node --experimental-strip-types --test tests/editor-assistant.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { violatingContentReason } from "../src/lib/content-safety.ts";
import {
  decorateWithIcons, emojiCount, findSavedNotes, inferTarget, isSavedNoteRequest, isUseUploadedCoverRequest,
  withoutEmoji,
  lookupSavedNoteAnswer, parseTitles, replaceRange, shouldAdoptUploadedCover,
  textSimilarity, wantsNoteIcons,
} from "../src/lib/editor-assistant.ts";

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
  assert.equal(inferTarget("给我几个图标", "titles"), "body");
  assert.equal(inferTarget("给正文加几个表情", "cover"), "body");
  assert.equal(inferTarget("开头改成一句反问", "titles"), "body");
  assert.equal(inferTarget("给封面加几个图标", "body"), "cover");
  assert.equal(wantsNoteIcons("给我几个图标"), true);
  assert.equal(wantsNoteIcons("按这篇笔记生成封面"), false);
  assert.equal(emojiCount("今天投了三份💡"), 1);
  assert.equal(withoutEmoji("今天投了三份💡"), "今天投了三份");
  assert.equal(decorateWithIcons("求职第130天。还在等回音。"), "求职第130天。 ✨还在等回音。 📝");
  assert.equal(decorateWithIcons("今天投了。\n\n晚上改了。"), "今天投了。 ✨\n\n晚上改了。 📝");
  assert.match(decorateWithIcons("今天又投了三份简历。\n\n晚上改了作品集。"), /简历。 ✨/);
});

test("blocks violating requests and keeps ordinary diary wording", () => {
  assert.equal(violatingContentReason("帮我写一段约炮经历"), "这个要求涉及违规内容，不能按这个改。原稿没有动。");
  assert.equal(violatingContentReason("保留事实，语气更像聊天"), null);
  assert.equal(violatingContentReason("给我几个图标"), null);
  assert.equal(
    violatingContentReason("那天很难受，但没有想过结束生命。", "那天很难受，但没有想过结束生命。"),
    null,
  );
});

const published120 = {
  id: "pub-120",
  week: 16,
  weekStart: "2026-12-21",
  indexInWeek: 0,
  phase: 2,
  pillar: "resume",
  lane: "求职日记",
  titleHint: "求职第120天｜从一路繁华到落寞收场",
  angle: "求职第120天",
  hooks: [],
  materials: [],
  status: "published",
  publishedAt: "2026-12-20",
  format: "story",
  draft: {
    titles: ["求职第120天｜从一路繁华到落寞收场"],
    titleIndex: 0,
    body: "求职第120天。这十天投了八十份，只等到两场面试。\n\n晚上把简历又改了一版。",
    tags: ["#求职日记"],
  },
};

const draft130 = {
  ...published120,
  id: "draft-130",
  week: 17,
  titleHint: "求职第130天｜挂了这边，又来了那边",
  status: "drafted",
  publishedAt: undefined,
  draft: {
    titles: ["求职第130天｜挂了这边，又来了那边"],
    titleIndex: 0,
    body: "求职第130天。还在等回音。",
    tags: [],
  },
};

test("asking for a saved note is a lookup, not a rewrite", () => {
  assert.equal(isSavedNoteRequest("把求职120天的那篇笔记给我一下"), true);
  assert.equal(isSavedNoteRequest("上一篇写了什么"), true);
  assert.equal(isSavedNoteRequest("给我五个更有吸引力的标题"), false);
  assert.equal(isSavedNoteRequest("根据标题写一篇正文"), false);
  assert.equal(isSavedNoteRequest("保留事实，语气更像聊天"), false);
  assert.equal(isSavedNoteRequest("参考求职120天那篇，语气再轻松一点"), false);
});

test("using an uploaded picture as the cover is not a redraw request", () => {
  assert.equal(isUseUploadedCoverRequest("用这个封面"), true);
  assert.equal(isUseUploadedCoverRequest("用这个图片"), true);
  assert.equal(isUseUploadedCoverRequest("用这张图"), true);
  assert.equal(isUseUploadedCoverRequest("直接用这张当封面"), true);
  assert.equal(isUseUploadedCoverRequest("参考这张图生成封面"), false);
  assert.equal(isUseUploadedCoverRequest("用这个风格重新画一张封面"), false);
  assert.equal(shouldAdoptUploadedCover("用这个封面", "keep"), true);
  assert.equal(shouldAdoptUploadedCover("用上传的图片作为封面", "use"), true);
  assert.equal(shouldAdoptUploadedCover("", "use"), true);
  assert.equal(shouldAdoptUploadedCover("背景换成浅色", "use"), false);
  assert.equal(shouldAdoptUploadedCover("参考上传的图片生成封面", "keep"), false);
});

test("lookup returns the published original, not a new draft", () => {
  const found = findSavedNotes([published120, draft130], draft130, "把求职120天的那篇笔记给我一下");
  assert.equal(found[0]?.id, "pub-120");
  const answer = lookupSavedNoteAnswer(
    [published120, draft130],
    draft130,
    "把求职120天的那篇笔记给我一下",
  );
  assert.match(answer, /已发布/);
  assert.match(answer, /这十天投了八十份，只等到两场面试/);
  assert.doesNotMatch(answer, /继续推进面试/);
});
