# 灵感笔记

面向刚起号的**图文博主**：选定人设 → 按爆款路径规划未来笔记 → 生成可发图文，帮你拉新涨粉。

## 交互说明

- **新用户**：先选起号方向（家居 / 美妆 / 汽车 / 离职 / 职场日常 / 生活记录）
- **日历首页**：默认展示未来 **4 周**路线，可往后翻继续生成
- **多人设**：每人设独立笔记库；顶栏可切换
- **生文**：站点共用 Cloudflare Workers AI（GLM-4.7-Flash，失败时回退 Qwen3-30B；服务端 `CLOUDFLARE_*`），用户不用配 Key
- **生图**：每人自备 [硅基流动](https://cloud.siliconflow.cn) Key（免费模型 Kolors，需实名）；登录后同步到账号，**不占用别人额度**
- **免费额度**：未登录可免费「生成正文」10 次，第 11 次起弹登录 / 注册。次数由服务端记（签名 Cookie + 每个网络每天 40 次的兜底），换浏览器或清 Cookie 也绕不开；标题、AI 助手等轻量修改不占这 10 次，只受每网络每天 120 次的上限。生成失败会退还次数

## 每次怎么打开

### A. 在 Cursor 云端对话里用

1. 打开这个 Cloud Agent / 项目会话（要保证开发服务在跑）
2. 看 Cursor 左侧或底部的 **Ports（端口）**
3. 找到 **43123** → **Open in Browser / 在浏览器打开**

当前开发地址：[灵感笔记](http://127.0.0.1:43123)

未配置 Supabase 时：本地模式，点「生成」也不拦登录（方便自测）。

### B. 本机长期用

```bash
npm install
cp .env.example .env.local   # 按需填写
npm run dev -- --port 43123 --hostname 127.0.0.1
```

也可把 `desktop/` 下的启动脚本复制到桌面双击打开。

## 免费上公网（推荐组合）

全程可走免费档（有额度上限）：

1. **Supabase（免费项目）**
   - 创建项目 → Settings → API，复制 Project URL 与 `anon` key
   - SQL Editor 执行仓库里的 [`supabase/schema.sql`](supabase/schema.sql)（含 `planner_state`、`user_cover_keys`、`user_covers`、`ai_usage`）。已建过库的项目补跑 [`supabase/migration-user-covers.sql`](supabase/migration-user-covers.sql) 和 [`supabase/migration-ai-usage.sql`](supabase/migration-ai-usage.sql)（后者是免费次数的计数表，不跑则不限次数）
   - Authentication → Providers → Email：建议关掉 **Confirm email**（个人用更省事）
   - 把 `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` 写入 `.env.local` 与 Netlify 环境变量

2. **Netlify 免费托管**
   - 导入本仓库 → 填同上环境变量 → Deploy
   - 得到公网链接；未登录可浏览，点「生成」需注册
   - 登录与云端同步经站点 `/api/sb` 中转到 Supabase，国内浏览器一般不必直连 `*.supabase.co`。改完代码后需重新 Deploy。本地 `next dev` 若本机也连不上 Supabase，仍需代理。

3. **文生 vs 生图 Key**
   - 文案 / 周选题：在 Netlify / `.env.local` 配置站点共用的 `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`（模型为 GLM-4.7-Flash，失败回退 Qwen3-30B）
   - 生图：每人自备 [硅基流动](https://cloud.siliconflow.cn) API Key（Kolors 免费，需实名）；注册弹窗或生成页填写，登录后写入 Supabase
   - 站点**不会**用共享服务端 Key 代付生图额度。本地调试可把你自己的 Key 写在 `.env.local` 的 `SILICONFLOW_API_KEY`，仅本机有效

登录后：规划数据、封面图与生图 Key 都会同步到 Supabase。

## 发文节奏

- **第 1 个月（第 1–4 周）**：每周 **1** 篇  
- **第 2 个月起**：每周 **2** 篇；求职与生活进展穿插  
- 选题标题在全年日历内不重复  

## 技术栈

Next.js · TypeScript · Tailwind · shadcn/ui · Supabase（可选）
