# 轴枢 Axislab · 管道行业观察（行业新闻站）

石油天然气管道及 CAD、GIS、AI 技术与行业发展的新闻采集与展示站点，是 Axislab 工作台「行业新闻」板块配套的独立仓库。站点品牌为 **轴枢（Axislab）**，Logo 套件位于 `assets/brand/`。

## Logo 套件（以轴枢为主题）

图标以“轴”的十字轴线穿过“枢”的中心轮毂构成，代表轴心与枢纽；提供以下 SVG：

| 文件 | 用途 |
|---|---|
| `assets/brand/axislab-mark.svg` | 标准色图标（浅色 / 品牌青底） |
| `assets/brand/axislab-mark-dark.svg` | 深色背景图标（夜色青底） |
| `assets/brand/axislab-mark-mono.svg` | 单色线条图标 |
| `assets/brand/axislab-logo-horizontal.svg` | 横版标志：图标 + 轴枢 + AXISLAB |
| `assets/brand/axislab-logo-horizontal-dark.svg` | 横版标志深色版 |
| `assets/brand/axislab-logo-stacked.svg` | 竖版标志（含“行业情报”副标） |
| `assets/brand/favicon.svg` | 浏览器图标 |
| `assets/brand/logo-preview.html` | Logo 套件预览页（明暗背景、品牌色与使用说明） |

- 在线站点：<https://wuyufan1219.github.io/Axislab-Industry-News/>
- 仓库地址：<https://github.com/wuyufan1219/Axislab-Industry-News>
- 工作台入口：Axislab 侧栏「工作台 → 行业新闻」（`/industry-news`），数据来自后端 `GET /api/v1/industry-news`

## 做什么

1. **采集**：`scripts/collect.mjs` 抓取 `config/sources.json` 中配置的公开信源，支持三种解析器：
   - 国家管网集团官网列表模板（集团新闻、工作动态、行业资讯、企业动态，可翻页）
   - 通用 HTML 列表（按信源配置的 `itemPattern` 命名分组提取标题、链接、日期、摘要）
   - RSS 2.0（`title` / `link` / `pubDate` / `description`）
2. **筛选**：按全局相关性关键词（油气管道、CAD/工业软件、GIS/遥感/北斗、AI/数字化）过滤，按噪声词（党建、巡视、论坛、招聘等）去噪，按有效期（默认 180 天）截断，同一 URL 与同一标题只保留一条。**AI 类内容只保留与 CAD、GIS、油气或具体行业组合的条目（AI + CAD、AI + GIS、AI + 油气），纯 AI 资讯不入库。**
3. **分类与打分**：按关键词命中数（`strongKeywords` 计 2 分）归入分类，同时记录命中的领域 `domains`；标题中出现国家标准/标准体系/政策等强信号时主分类优先归入「政策与标准」，出现事故/泄漏/防汛/抢险等信号时优先归入「安全与应急」。前端「油气/CAD/GIS/AI」标签允许按 `domains` 交叉命中（AI + GIS 等组合会同时出现在两个标签），「科技/政策/安全」只按主分类显示，避免正文出现“规范”“安全”等词就被误拉进栏目。重要度（0–100）= 基础分 45 + 类别基础分 + 官方信源 8 + 高价值词（每个 4、上限 16）+ 时效（7 天内 8、30 天内 4）+ 体裁调整（教程/指南 −22，宣传获奖 −14，常规通告 −6，政策标准 +10，事故应急 +10，工程进展 +6，AI 与 CAD/GIS/油气组合 +4）；达到 75 分标为「精选」。
   - 油气与管道、工程与项目、安全与应急、政策与标准、CAD 与设计、GIS 与空间信息、AI 与数字化、科技与装备、合作与交流、行业动态
4. **展示**：静态站点（无构建、无外部依赖），单页 hash 路由，界面与信息架构参考 <https://aihot.news/>：
   - 左侧边栏：品牌标签「管道观察」与六个入口：精选、全部动态、热点榜、行业日报、模型榜、重置监控（主题与收藏两个页签已移除）
   - 精选：顶部「当前热点」前 5 面板（完整榜单入口）+ 按日分组的信息流；全部动态：领域标签（全部、油气、CAD、GIS、AI、科技、政策、安全）、搜索框、按日分组的时间线（左侧时刻与圆点、右侧卡片、精选与 AI + CAD / AI + GIS 组合标签）
   - 热点榜：按重要度取前 20 条，前三名为焦点卡（大卡 + 两张侧卡），其余为继续看列表
   - 行业日报：左侧日报/周报/月报切换与往期列表，右侧报告版面（报头、件大事/来源/精选/阅读时长统计、头条与看点）
   - 模型榜：综合 / 编程 / 科研 / 专业办公 / 知识问答五个榜单切换，模型搜索、开源模型/国产模型筛选，表格含名次、模型与厂商、上线日期、评测覆盖、缓存命中价、输入价、输出价、AIHOT 评分
   - 重置监控：重置状态与上一次重置、最近原帖、四项统计、重置日历（按 AIHOT 历史记录日期标点并链接到历史页）、最近记录
   - 模型榜、重置监控直接采集 aihot.news 的公开页面（`/leaderboard` 与分类页 HTML、对应 `.md` 说明、`/codex-reset.md` 与 `/codex-reset` 页面统计及历史日历链接），由 `scripts/collect-aihot.mjs` 生成 `data/models.json`、`data/reset.json`
5. **供 Axislab 读取**：`data/news.json` 字段与 Axislab 后端 `GET /api/v1/industry-news` 返回结构一致（新增字段后端忽略）；Axislab 侧优先读取本地快照 `local-data/industry-news/news.json`，其次 jar 内置快照。

## 当前信源

| 信源 | 类型 | 领域 |
|---|---|---|
| 国家管网集团·集团新闻 | 官网列表（归档） | 油气管道 |
| 国家管网集团·工作动态 | 官网列表（翻页） | 油气管道 |
| 国家管网集团·行业资讯 | 官网列表（翻页） | 油气管道与能源 |
| 国家管网集团·企业动态 | 官网列表（翻页） | 油气管道 |
| 国际燃气网 | HTML 列表 | 燃气、LNG、管道运输价格 |
| 超图软件 | HTML 列表（官方） | GIS、遥感、空间智能、AI + GIS |
| 中望软件 / 中望软件·行业洞见 | HTML 列表（官方） | CAD、工业软件、3D 设计 |
| 浩辰CAD | HTML 列表（官方） | CAD、3D 设计、AI + CAD |
| 泰伯网 | HTML 列表 | 测绘、卫星、北斗、时空 AI |
| 量子位 | RSS | AI 相关，仅保留与 CAD、GIS、油气、行业组合的条目 |
| InfoQ | RSS | 软件架构与数字化，仅保留与具体行业组合的条目 |
| AIHOT（外站数据） | Markdown/HTML | 模型榜、Codex 重置监控（`collect-aihot.mjs`） |

## 目录

| 路径 | 内容 |
|---|---|
| `index.html`、`assets/` | 静态站点（`assets/style.css` 含对照 aihot.news 量测后的设计变量，`assets/app.js` 负责路由与六个视图） |
| `assets/brand/` | 轴枢（Axislab）Logo 套件：图标、横版/竖版标志、深色版、单色版、favicon 与预览页 |
| `assets/logos/` | 模型榜厂商 Logo（18 家厂商：OpenAI、Anthropic、Google、Meta、DeepSeek、Qwen、Amazon、Thinking Machines Lab、InclusionAI 等，未收录厂商回退为厂商首字徽章） |
| `assets/sources/` | 信源站点图标（8 个信源：国家管网、国际燃气网、超图软件、中望软件、浩辰CAD、泰伯网、量子位、InfoQ），信息流来源头像显示对应图标 |
| `data/news.json` | 最近一次行业新闻采集结果（含 `domains`、`time` 字段） |
| `data/models.json`、`data/reset.json` | 从 aihot.news 采集的五个模型榜（含评测覆盖与价格列）、重置监控（含日历日期）数据 |
| `config/sources.json` | 信源、相关性关键词、组合关键词、噪声词、分类与打分规则 |
| `scripts/collect.mjs` | 行业新闻采集脚本（Node.js 24+，零依赖） |
| `scripts/collect-aihot.mjs` | AIHOT 模型榜与重置监控采集脚本（Node.js 24+，零依赖） |
| `.github/workflows/collect.yml` | 每天定时运行两个采集脚本并提交 `data/*.json` |
| `.github/workflows/pages.yml` | 部署静态站点到 GitHub Pages |

## 本地运行

```bash
# 重新采集（需要能访问信源站点）
node scripts/collect.mjs

# 同时写入 Axislab 本地快照
node scripts/collect.mjs --out ../Axislab/apps/server/local-data/industry-news/news.json

# 本地预览静态站点（任意静态服务器均可）
npx --yes serve . -l 4173
# 或
python -m http.server 4173
```

## 数据格式

```json
{
  "site": { "name": "管道行业观察", "tagline": "…", "description": "…", "repoUrl": "…", "siteUrl": "…" },
  "generatedAt": "2026-12-21T06:40:00.000Z",
  "stats": { "total": 100, "byCategory": { "油气与管道": 45 } },
  "items": [
    {
      "id": "3006689",
      "title": "标题",
      "summary": "摘要",
      "source": "国家管网集团·集团新闻",
      "category": "油气与管道",
      "categoryKey": "oilgas",
      "publishedAt": "2026-12-14",
      "url": "https://www.pipechina.com.cn/front/news/3006689.html",
      "score": 85
    }
  ]
}
```

## 增加信源

- **RSS**：在 `config/sources.json` 的 `sources` 里追加 `{ "kind": "rss", "url": "..." }`。
- **结构稳定的 HTML 列表**：追加 `{ "kind": "html_list", "url": "...", "itemPattern": "<含 title/href/date 命名分组的正则>" }`。
- **新模板站点**：在 `scripts/collect.mjs` 中增加解析函数并在 `parseByKind` 分派。

每个信源都要遵守对应站点的 robots 与转载许可，站点只展示标题、摘要和原文链接，不转载全文。

## 后续：微信公众号

公众号文章需要登录态与外部采集，本仓库预留为外部推送来源：由采集工具把抓到的文章（标题、链接、发布时间、摘要、公众号名）写入 `data/news.json` 或新增 `kind: "external"` 的信源后统一去重、分类和打分。等拿到相关公众号清单与可用的采集链路后再接入。

## 与 AIHOT 路线的关系

当前仓库是静态站点 + 规则采集，先用最小成本跑通「采集 → 筛选 → 展示」闭环。后续需要 LLM 预筛、双次评分、事件归组、日报时，可升级到 AIHOT（MIT）的完整引擎，保留本仓库的 `config/sources.json` 与 `data/news.json` 字段作为输入。

## 许可

代码使用 MIT 许可证；信源内容版权归原作者所有，本站只做摘要与链接。
