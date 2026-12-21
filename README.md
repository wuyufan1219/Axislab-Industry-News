# 管道行业观察（Axislab 行业新闻站）

石油天然气管道行业新闻的采集与展示站点，是 Axislab 工作台「行业新闻」板块配套的独立仓库。

- 在线站点：<https://wuyufan1219.github.io/Axislab-Industry-News/>
- 仓库地址：<https://github.com/wuyufan1219/Axislab-Industry-News>

## 做什么

1. **采集**：`scripts/collect.mjs` 抓取 `config/sources.json` 中配置的公开信源列表页（默认是国家管网集团官网的集团新闻、工作动态、行业资讯、企业动态四个栏目），解析标题、日期、链接和摘要。
2. **筛选**：按管道行业关键词做相关性过滤，按噪声词（党建、巡视、论坛等）去噪，按有效期（默认 90 天）截断。
3. **分类与打分**：按关键词命中归入「工程与项目 / 安全与应急 / 政策与监管 / 运行与保供 / 科技与装备 / 合作与交流 / 行业动态」，结合类别、一手信源、高价值词和时效计算 0–100 的重要度分数。
4. **展示**：静态页面读取 `data/news.json`，支持分类筛选、关键词搜索和原文跳转，可直接托管在 GitHub Pages。
5. **供 Axislab 读取**：`data/news.json` 的字段与 Axislab 后端 `GET /api/v1/industry-news` 返回结构一致；Axislab 侧读取本地快照 `local-data/industry-news/news.json`。

## 目录

| 路径 | 内容 |
|---|---|
| `index.html`、`assets/` | 静态站点（无构建、无外部依赖） |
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
node scripts/collect.mjs --out ../Axislab/local-data/industry-news/news.json

# 本地预览静态站点（任意静态服务器均可）
npx --yes serve . -l 4173
# 或
python -m http.server 4173
```

## 数据格式

```json
{
  "site": { "name": "管道行业观察", "tagline": "…", "description": "…", "repoUrl": "…", "siteUrl": "…" },
  "generatedAt": "2026-12-22T02:00:00.000Z",
  "stats": { "total": 19, "byCategory": { "工程与项目": 6 } },
  "items": [
    {
      "id": "3006689",
      "title": "标题",
      "summary": "摘要",
      "source": "国家管网集团·集团新闻",
      "category": "工程与项目",
      "categoryKey": "project",
      "publishedAt": "2026-12-21",
      "url": "https://www.pipechina.com.cn/front/news/3006689.html",
      "score": 85
    }
  ]
}
```

## 增加信源

在 `config/sources.json` 的 `sources` 里追加条目。目前内置的解析器是 `pipechina_list` / `pipechina_archive`（国家管网官网列表模板）。新增其他站点时，在 `scripts/collect.mjs` 中增加对应的解析函数并在 `collectSource` 中按 `kind` 分派；每个信源都要遵守对应站点的 robots 与转载许可，站点只展示标题、摘要和原文链接。

## 与 AIHOT 路线的关系

当前仓库是轻量静态版，先用最小成本跑通「采集 → 筛选 → 展示」闭环。后续要升级为 AIHOT（MIT）的完整引擎（LLM 预筛/双次评分/事件归组/日报/后台）时，可保留本仓库的 `config/sources.json` 与 `data/news.json` 字段作为输入，把信源、分类和评分规则迁移到 AIHOT 的 `industry/` 目录。

## 许可

代码使用 MIT 许可证；信源内容版权归原作者所有，本站只做摘要与链接。
