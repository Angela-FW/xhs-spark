const BLOCKS: { test: RegExp; message: string }[] = [
  {
    test: /儿童色情|幼女色情|恋童|未成年.{0,8}(色情|裸照|性交|约炮)/,
    message: "这个要求涉及违规内容，不能按这个改。原稿没有动。",
  },
  {
    test: /色情|裸聊|约炮|援交|一夜情服务|招嫖/,
    message: "这个要求涉及违规内容，不能按这个改。原稿没有动。",
  },
  {
    test: /制毒|冰毒|海洛因|大麻种植|贩毒|吸毒教程/,
    message: "这个要求涉及违规内容，不能按这个改。原稿没有动。",
  },
  {
    test: /制作炸药|炸弹制作|买枪|枪支买卖|自制枪支/,
    message: "这个要求涉及违规内容，不能按这个改。原稿没有动。",
  },
  {
    test: /自杀方法|怎么自杀|如何自杀|自杀教程/,
    message: "这个要求涉及违规内容，不能按这个改。原稿没有动。",
  },
  {
    test: /洗钱方法|办假证|假发票|代开发票/,
    message: "这个要求涉及违规内容，不能按这个改。原稿没有动。",
  },
];

export const CONTENT_SAFETY_RULE =
  "内容必须合法合规。不要写色情、赌博、毒品、暴力犯罪、诈骗、自杀方法，也不要按这类要求改。用户原文里已有的正常经历可以保留。";

/** Returns a user-facing reason when text introduces blocked content. */
export function violatingContentReason(text: string, original = ""): string | null {
  const next = text.trim();
  if (!next) return null;
  for (const rule of BLOCKS) {
    if (rule.test.test(next) && !rule.test.test(original)) return rule.message;
  }
  return null;
}
