// node --experimental-strip-types --import ./tests/register-ts-ext.mjs --test tests/diary-day.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import {
  diaryDayOfNote,
  maxDiaryDay,
} from "../src/lib/persona-planners.ts";
import {
  alignDiaryTitleDay,
  diaryBodyMissesDay,
  generateTitleCandidates,
  readableTitleOptions,
} from "../src/lib/note-gen.ts";

const persona = {
  presetId: "resign",
  name: "离职博主",
  age: 38,
  gender: "女",
  background: "产品经理",
  stage: "离职重启",
  voice: "具体、真实",
  audience: "正在求职的人",
  trustAnchors: [],
  topicSeeds: { restart: [], "age-edu": [], resume: [], interview: [], rejection: [], choice: [], life: [] },
  phases: [],
  noteTags: [],
  contentMix: "job",
};

const diaryPost = {
  id: "w18-p1",
  week: 18,
  weekStart: "2027-01-04",
  indexInWeek: 0,
  phase: 2,
  pillar: "resume",
  lane: "求职日记",
  titleHint: "求职第130天｜挂了这边，又来了那边",
  angle: "求职第130天。上一个10天新增面邀1。",
  hooks: ["求职日记"],
  materials: [],
  status: "drafted",
  format: "story",
};

test("title candidates with a later day do not raise the series floor", () => {
  const note = {
    titleHint: "求职第130天｜挂了这边，又来了那边",
    draft: {
      titles: [
        "求职第130天｜挂了这边，又来了那边",
        "求职第140天｜简历和真实焦虑",
      ],
      titleIndex: 0,
      body: "求职第130天。今天是正式失业的第140天。",
    },
  };
  assert.equal(diaryDayOfNote(note), 130);
  assert.equal(maxDiaryDay([
    { titleHint: "求职第120天｜从一路繁华到落寞收场" },
    note,
  ]), 130);
});

test("after day 120 the next occupied day stays 130, not 140", () => {
  assert.equal(
    maxDiaryDay([{ titleHint: "求职第120天｜从一路繁华到落寞收场" }]) + 10,
    130,
  );
});

test("saved 140 titles are rewritten back to this note's 130", () => {
  assert.equal(
    alignDiaryTitleDay("求职第140天｜简历和真实焦虑", 130),
    "求职第130天｜简历和真实焦虑",
  );
  const picked = readableTitleOptions(diaryPost, persona, [
    "求职第130天｜挂了这边，又来了那边",
    "求职第140天｜简历和真实焦虑",
    "求职第140天｜新增面邀1",
  ]);
  assert.equal(picked.replaced, true);
  assert.ok(picked.titles.every((title) => title.includes("求职第130天")));
  assert.ok(picked.titles.every((title) => !title.includes("140")));
});

test("local diary titles stay on the planned day", () => {
  const titles = generateTitleCandidates(diaryPost, persona, 0);
  assert.ok(titles.length > 0);
  assert.ok(titles.every((title) => title.startsWith("求职第130天｜")));
});

test("a 130 body that writes day 140 is rejected", () => {
  assert.equal(
    diaryBodyMissesDay(
      "求职第130天｜挂了这边，又来了那边",
      "求职第130天。今天是正式失业的第140天。",
    ),
    true,
  );
  assert.equal(
    diaryBodyMissesDay(
      "求职第130天｜挂了这边，又来了那边",
      "求职第130天。这一个间隔又推进了一点。",
    ),
    false,
  );
});
