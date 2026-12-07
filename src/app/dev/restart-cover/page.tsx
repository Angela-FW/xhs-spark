"use client";

import { useEffect, useState } from "react";
import { collectRestartCoverFacts, composeRestartSeriesCover } from "@/lib/restart-cover";

const persona = {
  age: 37,
  name: "quiethope",
  background: "产品经理",
  stage: "离职重启",
};

export default function RestartCoverPreview() {
  const [urls, setUrls] = useState<string[]>([]);

  useEffect(() => {
    const sample = collectRestartCoverFacts({
      persona,
      title: "重启第76天｜用WorkBuddy重建生活秩序",
      body: "更有条理的生活从这里开始~\n- 规划任务\n- 管理日程\n- 专注目标\n- 享受生活",
    });
    const next = collectRestartCoverFacts({
      persona,
      title: "重启第12天｜先把简历改完",
      body: "今天只做这一件\n- 改简历\n- 投三家\n- 早起\n- 散步",
      coverPrompt: "12天\n先改简历\n投完再停\n改简历、投三家、早起、散步\n今天只做这一件~",
    });
    void Promise.all([
      composeRestartSeriesCover(sample),
      composeRestartSeriesCover(next),
    ]).then(setUrls);
  }, []);

  return (
    <main style={{ display: "flex", gap: 16, padding: 16, background: "#eee" }}>
      {urls.map((url) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={url} src={url} alt="重启笔记封面预览" style={{ width: 360 }} />
      ))}
    </main>
  );
}
