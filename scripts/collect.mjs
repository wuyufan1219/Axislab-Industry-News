#!/usr/bin/env node
/**
 * 管道行业观察 · 采集脚本（零依赖，Node 24+）。
 *
 * 职责：抓取 config/sources.json 中配置的公开信源列表页，解析标题/日期/链接/摘要，
 *       按关键词去噪、分类、打分，输出 data/news.json 供静态站点与 Axislab 工作台读取。
 * 非职责：不登录、不调用付费服务、不抓取登录后内容；只在信源列表页和（必要时）文章页
 *         meta description 中读取公开信息，不做全文转载。
 *
 * 用法：
 *   node scripts/collect.mjs                     # 写入 data/news.json
 *   node scripts/collect.mjs --out <file>        # 写入指定文件（如 Axislab 本地快照）
 *   node scripts/collect.mjs --no-enrich         # 跳过文章页摘要补全
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const outArg = args.indexOf('--out')
const outFile = outArg >= 0 ? path.resolve(args[outArg + 1]) : path.join(root, 'data/news.json')
const noEnrich = args.includes('--no-enrich')

/** 读取信源配置；配置缺失时直接报错退出，避免用空数据覆盖线上文件。 */
async function loadConfig() {
  const raw = await readFile(path.join(root, 'config/sources.json'), 'utf8')
  return JSON.parse(raw)
}

/** 解码常见 HTML 实体，列表页摘要与 meta description 都可能带实体。 */
function decodeEntities(text) {
  return String(text ?? '')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/** 去掉 HTML 标签并压缩空白，摘要只保留纯文本。 */
function stripTags(html) {
  return decodeEntities(String(html ?? '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

/** 发起一次 GET；超时或非 2xx 直接抛出，由调用方决定跳过该信源。 */
async function fetchHtml(url, cfg) {
  const response = await fetch(url, {
    headers: {
      'user-agent': cfg.collect.userAgent,
      accept: 'text/html,application/xhtml+xml',
      'accept-language': 'zh-CN,zh;q=0.9',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(cfg.collect.requestTimeoutMs),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} ${url}`)
  return await response.text()
}

/**
 * 解析国家管网集团官网列表模板（/gzdt.html、/industrynews.html、/qydt.html、/groupnews.html 共用）。
 * 每个条目形如：<div class="li"><div class="y">2026.12.21</div><div class="t" title="…">…</div><a href="/front/news/N.html">…</a><div class="desc">…</div></div>
 * 按 <div class="li"> 分块解析，缺失 desc 的条目留空，由后续补全步骤处理。
 */
function parsePipechina(html, source) {
  const items = []
  const chunks = String(html ?? '').split('<div class="li">').slice(1)
  for (const chunk of chunks) {
    const date = chunk.match(/<div class="y">\s*([^<]+?)\s*<\/div>/)?.[1]
    const titleMatch = chunk.match(/<div class="t"[^>]*title="([^"]*)"/) ?? chunk.match(/title="([^"]+)"/)
    const href = chunk.match(/href="(\/front\/news\/\d+\.html)"/)?.[1]
    if (!date || !titleMatch || !href) continue
    const desc = chunk.match(/<div class="desc">([\s\S]*?)<\/div>/)?.[1] ?? ''
    items.push({
      title: decodeEntities(titleMatch[1]).trim(),
      url: new URL(href, 'https://www.pipechina.com.cn').href,
      publishedAt: date.trim().replace(/\./g, '-'),
      summary: stripTags(desc),
      source: source.name,
      sourceId: source.id,
    })
  }
  return items
}

/** 列表分页地址：第一页为栏目页，后续为 <栏目>/p/<n>.html。 */
function pageUrl(baseUrl, page) {
  if (page === 1) return baseUrl
  return baseUrl.replace(/\.html$/, `/p/${page}.html`)
}

/** 抓取一个信源配置下的全部条目；某一页失败只记录警告，不影响其他信源。 */
async function collectSource(source, cfg) {
  const pages = source.kind === 'pipechina_archive' ? 1 : Math.max(1, source.pages ?? 1)
  const collected = []
  for (let page = 1; page <= pages; page += 1) {
    const url = pageUrl(source.url, page)
    try {
      const html = await fetchHtml(url, cfg)
      const parsed = parsePipechina(html, source)
      if (!parsed.length) console.warn(`[warn] ${source.name} 第 ${page} 页未解析到条目：${url}`)
      collected.push(...parsed)
    } catch (error) {
      console.warn(`[warn] ${source.name} 第 ${page} 页失败：${error.message}`)
    }
  }
  return collected
}

/** 分类：按关键词命中数选最高者，平手时按配置顺序取先者，全空落默认分类。 */
function classify(item, cfg) {
  const text = `${item.title} ${item.summary}`
  let best = { ...cfg.defaultCategory, hits: 0 }
  for (const category of cfg.categories) {
    const hits = category.keywords.filter((keyword) => text.includes(keyword)).length
    if (hits > best.hits) best = { ...category, hits }
  }
  return best
}

/** 过滤噪声与过期条目；excludePatterns 命中标题或摘要即丢弃，要求相关性的信源还须命中管道关键词。 */
function keepItem(item, cfg, now) {
  const text = `${item.title} ${item.summary}`
  if (cfg.excludePatterns.some((pattern) => text.includes(pattern))) return false
  const source = cfg.sources.find((entry) => entry.id === item.sourceId)
  if (source?.requireKeywords !== false && !cfg.relevanceKeywords.some((keyword) => text.includes(keyword))) return false
  const time = Date.parse(`${item.publishedAt}T00:00:00+08:00`)
  if (Number.isNaN(time)) return false
  const ageDays = (now - time) / 86_400_000
  return ageDays <= cfg.collect.maxAgeDays && ageDays >= -1
}

/** 重要度打分：类别基础分 + 一手信源 + 高价值关键词 + 时效；结果限制在 0–100。 */
function scoreItem(item, category, cfg, now) {
  const boost = cfg.scoreBoosts
  const title = item.title
  let score = 50 + category.baseScore + boost.officialFirstParty
  let keywordHits = 0
  for (const keyword of boost.highValueKeywords) {
    if (title.includes(keyword)) keywordHits += 1
  }
  score += Math.min(boost.maxKeywordBoost, keywordHits * boost.perKeyword)
  const ageDays = (now - Date.parse(`${item.publishedAt}T00:00:00+08:00`)) / 86_400_000
  if (ageDays <= 7) score += boost.recent7Days
  else if (ageDays <= 30) score += boost.recent30Days
  return Math.max(0, Math.min(100, Math.round(score)))
}

/** 为缺少摘要的靠前条目补取文章页 meta description；失败则保持空摘要。 */
async function enrichSummary(items, cfg) {
  let count = 0
  for (const item of items) {
    if (count >= cfg.collect.enrichTop) break
    if (item.summary) continue
    count += 1
    try {
      const html = await fetchHtml(item.url, cfg)
      const desc = html.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1]
      if (desc) item.summary = stripTags(desc)
    } catch (error) {
      console.warn(`[warn] 摘要补全失败 ${item.url}：${error.message}`)
    }
  }
}

/** 主流程：采集 → 去重 → 过滤 → 打分 → 补摘要 → 排序 → 写文件。 */
async function main() {
  const cfg = await loadConfig()
  const now = Date.now()

  const raw = []
  for (const source of cfg.sources) {
    const items = await collectSource(source, cfg)
    console.log(`[collect] ${source.name}: ${items.length} 条`)
    raw.push(...items)
  }

  // 同一 URL 在多栏目重复出现时只保留一份，优先保留带摘要的那份。
  const byUrl = new Map()
  for (const item of raw) {
    const existing = byUrl.get(item.url)
    if (!existing || (!existing.summary && item.summary)) byUrl.set(item.url, item)
  }

  const items = []
  for (const item of byUrl.values()) {
    if (!keepItem(item, cfg, now)) continue
    const category = classify(item, cfg)
    items.push({
      id: item.url.match(/(\d+)\.html$/)?.[1] ?? item.url,
      title: item.title,
      summary: item.summary,
      source: item.source,
      category: category.name,
      categoryKey: category.key,
      publishedAt: item.publishedAt,
      url: item.url,
      score: scoreItem(item, category, cfg, now),
    })
  }

  items.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.score - a.score || a.id.localeCompare(b.id))
  const limited = items.slice(0, cfg.collect.maxItems)
  if (!noEnrich) await enrichSummary(limited, cfg)

  const byCategory = {}
  for (const item of limited) byCategory[item.category] = (byCategory[item.category] ?? 0) + 1

  const payload = {
    site: {
      name: cfg.site.name,
      tagline: cfg.site.tagline,
      description: cfg.site.description,
      repoUrl: cfg.site.repoUrl,
      siteUrl: cfg.site.siteUrl,
    },
    generatedAt: new Date(now).toISOString(),
    stats: { total: limited.length, byCategory },
    items: limited,
  }

  await mkdir(path.dirname(outFile), { recursive: true })
  await writeFile(outFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  console.log(`[done] 写入 ${outFile}，共 ${limited.length} 条（原始去重 ${byUrl.size} 条）`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
