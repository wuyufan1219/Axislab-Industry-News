# 管道行业观察（Axislab 行业新闻站）

石油天然气管道及 CAD、GIS、AI 技术与行业发展的新闻采集与展示站点，是 Axislab 工作台「行业新闻」板块配套的独立仓库。

- 在线站点：<https://wuyufan1219.github.io/Axislab-Industry-News/>
- 仓库地址：<https://github.com/wuyufan1219/Axislab-Industry-News>
- 工作台入口：Axislab 侧栏「工作台 → 行业新闻」（`/industry-news`），数据来自后端 `GET /api/v1/industry-news`

## 做什么

1. **采集**：`scripts/collect.mjs` 抓取 `config/sources.json` 中配置的公开信源，支持三种解析器：
   - 国家管网集团官网列表模板（集团新闻、工作动态、行业资讯、企业动态，可翻页）
   - 通用 HTML 列表（按信源配置的 `itemPattern` 命名分组提取标题、链接、日期、摘要）
   - RSS 2.0（`title` / `link` / `pubDate` / `description`）
2. **筛选**：按全局相关性关键词（油气管道、CAD/工业软件、GIS/遥感/北斗、AI/数字化）过滤，按噪声词（党建、巡视、论坛、招聘等）去噪，按有效期（默认 180 天）截断，同一 URL 与同一标题只保留一条。
3. **分类与打分**：按关键词命中数（`strongKeywords` 计 2 分）归入以下分类，结合类别基础分、官方信源加分、高价值词和时效计算 0–100 的「重要度」：
   - 油气与管道、工程与项目、安全与应急、政策与标准、CAD 与设计、GIS 与空间信息、AI 与数字化、科技与装备、合作与交流、行业动态
4. **展示**：静态站点（无构建、无外部依赖），界面风格参考 <https://aihot.news/>：暖纸色底、左侧分类轨道、粘性顶栏与搜索、当前热点排行（前 5）、按日分组的信息流与重要度条，支持分类筛选和关键词搜索。
5. **供 Axislab 读取**：`data/news.json` 字段与 Axislab 后端 `GET /api/v1/industry-news` 返回结构一致；Axislab 侧优先读取本地快照 `local-data/industry-news/news.json`，其次 jar 内置快照。

## 当前信源

| 信源 | 类型 | 领域 |
|---|---|---|
| 国家管网集团·集团新闻 | 官网列表（归档） | 油气管道 |
| 国家管网集团·工作动态 | 官网列表（翻页） | 油气管道 |
| 国家管网集团·行业资讯 | 官网列表（翻页） | 油气管道与能源 |
| 国家管网集团·企业动态 | 官网列表（翻页） | 油气管道 |
| 国际燃气网 | HTML 列表 | 燃气、LNG、管道运输价格 |
| 超图软件 | HTML 列表（官方） | GIS、遥感、空间智能 |
| 中望软件 | HTML 列表（官方） | CAD、工业软件、3D 设计 |
| 泰伯网 | HTML 列表 | 测绘、卫星、北斗、时空 AI |
| 量子位 | RSS | 人工智能行业与技术 |
| InfoQ | RSS | 软件架构、AI 工程与数字化 |

## 目录

| 路径 | 内容 |
|---|---|
| `index.html`、`assets/` | 静态站点（`assets/style.css` 含设计变量与 Hallmark 设计记录注释，`assets/app.js` 负责渲染） |
| `data/news.json` | 最近一次采集结果 |
| `config/sources.json` | 信源、相关性关键词、噪声词、分类与打分规则 |
| `scripts/collect.mjs` | 采集脚本（Node.js 24+，零依赖） |
| `.github/workflows/collect.yml` | 每天定时采集并提交 `data/news.json` |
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
