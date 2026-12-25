// node --experimental-strip-types --test tests/note-tags.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import {
  assembleNoteTags,
  buildLocalNoteTags,
  cleanSavedNoteTags,
  groundModelBuckets,
  MAX_NOTE_TAGS,
  normalizeTagWord,
  parseModelTagBuckets,
  sanitizePersonaTags,
} from "../src/lib/note-tags.ts";

const homePersona = {
  presetId: "home",
  name: "家居博主",
  age: 28,
  gender: "女",
  background: "租房改造",
  stage: "图文起号：低成本布置12平次卧",
  voice: "实用不踩雷",
  audience: "租房想做小户型收纳的人",
  trustAnchors: [],
  topicSeeds: { restart: [], "age-edu": [], resume: [], interview: [], rejection: [], choice: [], life: [] },
  phases: [],
  noteTags: ["#家居", "#租房改造", "#小户型收纳"],
  contentMix: "life",
};

const resignPersona = {
  presetId: "resign",
  name: "离职博主",
  age: 37,
  gender: "女",
  background: "双非本科",
  stage: "离职后求职重启",
  voice: "真诚短句",
  audience: "30+正在求职的人",
  trustAnchors: [],
  topicSeeds: { restart: [], "age-edu": [], resume: [], interview: [], rejection: [], choice: [], life: [] },
  phases: [],
  noteTags: ["#求职", "#离职", "#30岁求职"],
  contentMix: "job",
};

test("normalizes hashtags, converts 30+ to 30岁, and drops internal/vague/spam words", () => {
  assert.equal(normalizeTagWord(" #30+求职 "), "30岁求职");
  assert.equal(normalizeTagWord("1. 「次卧改造」"), "次卧改造");
  assert.deepEqual(
    sanitizePersonaTags(["离职", "#离职", "#离职重启", "#真实分享", "#拒信与复盘", "#小红书", "#求职"]),
    ["#离职", "#求职"],
  );
});

test("assembles up to 10 search tags across 5 layers, rejecting hallucinated content tags and near-duplicates", () => {
  const tags = assembleNoteTags({
    buckets: {
      content: [
        "AI产品经理",
        "面试准备",
        "面试经验",
        "面试心得",
        "作品集优化",
        "简历",
        "简历投递",
        "裸辞旅游",
        "副业赚钱",
      ],
      audience: ["30+求职", "双非本科"],
      domain: ["求职", "离职", "真实分享"],
      format: ["求职干货", "干货"],
      series: ["求职日记"],
    },
    corpus: "求职第32天｜终于有面试了\n这周投递了15份简历，收到一家AI产品经理面试，把作品集又改了一版。",
  });

  assert.ok(tags.length >= 6 && tags.length <= MAX_NOTE_TAGS);
  assert.ok(tags.includes("#AI产品经理"));
  assert.ok(tags.includes("#作品集优化"));
  assert.ok(tags.includes("#简历投递"));
  assert.ok(!tags.includes("#简历"), "bare #简历 should be replaced by #简历投递");
  assert.ok(!tags.includes("#裸辞旅游"), "ungrounded tag must be filtered out");
  assert.ok(!tags.includes("#副业赚钱"), "ungrounded tag must be filtered out");
  assert.ok(!tags.includes("#真实分享"), "vague tag must be filtered out");
  assert.equal(tags.at(-1), "#求职日记", "series tag stays at the end");
});

test("builds distinct tags across different personas and titles", () => {
  const homeTags = buildLocalNoteTags({
    persona: homePersona,
    post: { format: "tips", pillar: "life" },
    title: "周末200块把次卧书桌收纳理顺了",
    body: "租房第二年，买了抽屉盒把书桌收纳整理干净了。",
    collectionName: "改造日记",
  });
  const jobTags = buildLocalNoteTags({
    persona: resignPersona,
    post: { format: "story", pillar: "interview" },
    title: "求职第32天｜收到AI产品一面邀请",
    body: "投了15份简历，今天收到AI产品经理面试，晚上改完了作品集。",
  });

  assert.ok(homeTags.some((t) => t.includes("收纳") || t.includes("改造")));
  assert.ok(!homeTags.includes("#生活进展"));
  assert.ok(!jobTags.includes("#面试现场"));
  assert.notDeepEqual(homeTags, jobTags);
});

test("model domain, audience and format words must trace back to the persona or this note", () => {
  const corpus = "求职第32天｜终于有面试了\n投递了15份简历，收到AI Agent创业公司的面试邀请，作品集又改了一版。";
  const grounded = groundModelBuckets(
    {
      content: ["AIAgent面试", "简历修改"],
      domain: ["职场日常", "求职"],
      audience: ["职场退路", "30岁求职"],
      format: ["面试复盘", "副业攻略"],
      series: ["求职日记"],
    },
    { persona: resignPersona, corpus },
  );
  assert.ok(!grounded.domain.includes("职场日常"));
  assert.ok(grounded.domain.includes("求职"));
  assert.ok(!grounded.audience.includes("职场退路"));
  assert.ok(grounded.audience.includes("30岁求职"));
  assert.deepEqual(grounded.format, ["面试复盘"]);

  const tags = assembleNoteTags({ buckets: grounded, pinned: resignPersona.noteTags, corpus });
  assert.ok(!tags.includes("#职场日常") && !tags.includes("#职场退路"));
  assert.ok(tags.includes("#求职"));
});

test("cleans legacy bloated draft tags and parses JSON model buckets", () => {
  const cleaned = cleanSavedNoteTags([
    "#离职",
    "离职",
    "#离职重启",
    "#求职",
    "#求职经验",
    "#真实分享",
    "#面试现场",
    "#简历",
    "#AI产品经理",
  ]);
  assert.ok(!cleaned.includes("离职"));
  assert.ok(!cleaned.includes("#真实分享"));
  assert.ok(!cleaned.includes("#面试现场"));
  assert.ok(!cleaned.includes("#求职经验"));
  assert.ok(cleaned.includes("#AI产品经理"));

  const parsed = parseModelTagBuckets(
    '```json\n{"content":["书桌收纳","次卧改造"],"audience":["租房党"],"domain":["家居"],"format":["收纳技巧"],"series":[]}\n```',
  );
  assert.deepEqual(parsed.content, ["书桌收纳", "次卧改造"]);
  assert.deepEqual(parsed.audience, ["租房党"]);
});
