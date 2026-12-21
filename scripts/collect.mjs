#!/usr/bin/env node
/**
 * 管道行业观察 · 采集脚本（零依赖，Node 24+）。
 *
 * 职责：抓取 config/sources.json 中配置的公开信源（国家管网列表页、通用 HTML 列表、RSS），
 *       解析标题/日期/链接/摘要，按关键词去噪、分类、打分，输出 data/news.json 供静态站点与
 *       Axislab 工作台读取。
 * 非职责：不登录、不调用付费服务、不抓取登录后内容；只在信源列表页、RSS 与（必要时）文章页
 *        meta description 中读取公开信息，不做全文转载。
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

/** 解码常见 HTML 实体，列表页摘要、RSS CDATA 与 meta description 都可能带实体。 */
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

/** 去掉 CDATA 包裹、HTML 标签并压缩空白，摘要只保留纯文本。先解码实体再剥标签，避免 RSS 里转义过的标签残留为正文。 */
function stripTags(html) {
  const text = String(html ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  const decoded = decodeEntities(text)
  return decodeEntities(decoded.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

/** 把带 query 的链接归一化：去掉 utm_* 等跟踪参数，避免同一文章被当成两条。 */
function normalizeUrl(href, base) {
  try {
    const url = new URL(href, base)
    for (const key of [...url.searchParams.keys()]) {
      if (key.startsWith('utm_') || key === 'spm' || key === 'from') url.searchParams.delete(key)
    }
    url.hash = ''
    return url.href
  } catch {
    return null
  }
}

/**
 * 将各种日期写法归一为 { date: 'yyyy-MM-dd', time: 'HH:mm' }；无法识别时返回 null。
 * 列表页只有日期时 time 为空字符串，不编造发布时间；带时刻的来源（RSS、datetime）按北京时间取时分。
 */
function normalizeDateTime(value) {
  const text = String(value ?? '').trim()
  const direct = text.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/)
  if (direct) {
    const date = `${direct[1]}-${String(direct[2]).padStart(2, '0')}-${String(direct[3]).padStart(2, '0')}`
    const time = direct[4] ? `${String(direct[4]).padStart(2, '0')}:${direct[5]}` : ''
    return { date, time }
  }
  const parsed = Date.parse(text)
  if (Number.isNaN(parsed)) return null
  // 统一按北京时间取日期与时分，避免 UTC 与东八区跨日造成错位。
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(parsed))
  const pick = (type) => parts.find((part) => part.type === type)?.value ?? ''
  return { date: `${pick('year')}-${pick('month')}-${pick('day')}`, time: `${pick('hour')}:${pick('minute')}` }
}

/** 发起一次 GET；超时或非 2xx 直接抛出，由调用方决定跳过该信源。 */
async function fetchHtml(url, cfg) {
  const response = await fetch(url, {
    headers: {
      'user-agent': cfg.collect.userAgent,
      accept: 'text/html,application/xhtml+xml,application/xml',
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
    const stamp = normalizeDateTime(date)
    if (!stamp) continue
    items.push({
      title: decodeEntities(titleMatch[1]).trim(),
      url: new URL(href, 'https://www.pipechina.com.cn').href,
      publishedAt: stamp.date,
      time: stamp.time,
      summary: stripTags(desc),
      source: source.name,
      sourceId: source.id,
    })
  }
  return items
}

/**
 * 解析通用 HTML 列表：按信源配置的 itemPattern（含 title/href/date 命名分组）逐条匹配。
 * 只用于结构稳定的公开列表页；分页由 pages 控制，后续页地址约定为在 .html 前插入 /p/N。
 */
function parseHtmlList(html, source) {
  const items = []
  if (!source.itemPattern) {
    console.warn(`[warn] ${source.name} 缺少 itemPattern，已跳过`)
    return items
  }
  const pattern = new RegExp(source.itemPattern, 'g')
  for (const match of String(html ?? '').matchAll(pattern)) {
    const groups = match.groups ?? {}
    const href = groups.href?.trim()
    const title = decodeEntities(groups.title ?? '').trim()
    const stamp = normalizeDateTime(groups.date ?? groups.datetime ?? '')
    const url = href ? normalizeUrl(href, source.url) : null
    if (!url || !title || !stamp) continue
    items.push({
      title,
      url,
      publishedAt: stamp.date,
      time: stamp.time,
      summary: stripTags(groups.summary ?? ''),
      source: source.name,
      sourceId: source.id,
    })
  }
  return items
}

/** 解析 RSS 2.0/Atom 常见字段：item 内取 title/link/pubDate/description。 */
function parseRss(xml, source) {
  const items = []
  const blocks = String(xml ?? '').match(/<item\b[\s\S]*?<\/item>/g) ?? []
  for (const block of blocks) {
    const title = stripTags(block.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '')
    const link = decodeEntities(block.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? '').trim()
    const pubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] ?? ''
    let summary = stripTags(block.match(/<description>([\s\S]*?)<\/description>/)?.[1] ?? '')
    // InfoQ 的 description 只有“点击查看原文”链接，不应作为摘要展示。
    if (/^点击查看原文[>»]?$/.test(summary)) summary = ''
    const stamp = normalizeDateTime(pubDate)
    const url = link ? normalizeUrl(link, source.url) : null
    if (!url || !title || !stamp) continue
    items.push({ title, url, publishedAt: stamp.date, time: stamp.time, summary, source: source.name, sourceId: source.id })
  }
  return items
}

/** 列表分页地址：第一页为栏目页，后续为 <栏目>/p/<n>.html。 */
function pageUrl(baseUrl, page) {
  if (page === 1) return baseUrl
  return baseUrl.replace(/\.html$/, `/p/${page}.html`)
}

/** 按信源 kind 选择解析器；未知 kind 记录警告并跳过。 */
function parseByKind(html, source) {
  if (source.kind === 'pipechina_archive' || source.kind === 'pipechina_list') return parsePipechina(html, source)
  if (source.kind === 'html_list') return parseHtmlList(html, source)
  if (source.kind === 'rss') return parseRss(html, source)
  console.warn(`[warn] 未知信源类型 ${source.kind}（${source.name}），已跳过`)
  return []
}

/** 抓取一个信源配置下的全部条目；某一页失败只记录警告，不影响其他信源。 */
async function collectSource(source, cfg) {
  // RSS 与 html_list 默认只抓第一页；国家管网列表可通过 pages 翻页。
  const pages = source.kind === 'pipechina_list' ? Math.max(1, source.pages ?? 1) : 1
  const collected = []
  for (let page = 1; page <= pages; page += 1) {
    const url = pageUrl(source.url, page)
    try {
      const html = await fetchHtml(url, cfg)
      const parsed = parseByKind(html, source)
      if (!parsed.length) console.warn(`[warn] ${source.name} 第 ${page} 页未解析到条目：${url}`)
      collected.push(...parsed)
    } catch (error) {
      console.warn(`[warn] ${source.name} 第 ${page} 页失败：${error.message}`)
    }
  }
  return collected
}

/**
 * 分类：按关键词命中数选最高者（strongKeywords 命中计 2 分），平手取配置顺序先者，全空落默认分类。
 * 同时返回命中的全部领域 key（domains），供前端筛选「AI + GIS」「AI + CAD」这类组合条目。
 */
// 标题出现以下强信号时，主分类优先给政策标准或安全应急，避免被正文里的“国家管网”“管网”等油气词抢走。
const POLICY_TITLE_SIGNAL = /国家标准|行业标准|标准体系|标准发布|发布标准|政策|规划印发|规划发布|发展规划|专项规划|五年规划|发展改革委|国家能源局|条例|法规|通知|办法|指导意见|白皮书/
const SAFETY_TITLE_SIGNAL = /事故|泄漏|爆炸|应急|抢险|防汛|防台|抗洪|台风|隐患|灾害|火灾|险情/

function classify(item, cfg) {
  const text = `${item.title} ${item.summary}`
  let best = { ...cfg.defaultCategory, hits: 0 }
  const domains = []
  for (const category of cfg.categories) {
    const strong = new Set(category.strongKeywords ?? [])
    let hits = 0
    for (const keyword of category.keywords) {
      if (text.includes(keyword)) hits += strong.has(keyword) ? 2 : 1
    }
    if (hits > 0) domains.push(category.key)
    // 政策/安全信号出现在标题时主分类加 2 分，确保标准发布、事故应急类标题归入对应栏目。
    if (category.key === 'policy' && POLICY_TITLE_SIGNAL.test(item.title)) hits += 2
    if (category.key === 'safety' && SAFETY_TITLE_SIGNAL.test(item.title)) hits += 2
    if (hits > best.hits) best = { ...category, hits }
  }
  return { category: best, domains }
}

/** 过滤噪声与过期条目；excludePatterns 命中标题或摘要即丢弃，并要求命中全局相关性关键词。 */
function keepItem(item, cfg, now) {
  const text = `${item.title} ${item.summary}`
  if (cfg.excludePatterns.some((pattern) => text.includes(pattern))) return false
  if (!cfg.relevanceKeywords.some((keyword) => text.includes(keyword))) return false
  const time = Date.parse(`${item.publishedAt}T00:00:00+08:00`)
  if (Number.isNaN(time)) return false
  const ageDays = (now - time) / 86_400_000
  return ageDays <= cfg.collect.maxAgeDays && ageDays >= -1
}

/**
 * 识别内容体裁：教程/指南、宣传获奖、政策标准、事故应急、工程进展或普通资讯。
 * 教程与营销稿降权，政策标准/事故应急/工程进展加权，避免操作教程和获奖稿挤进精选。
 */
function contentKind(item) {
  const text = `${item.title} ${item.summary}`
  if (/教程|指南|教你|技巧|三步|五种|步骤|入门|实例|攻略|实操|怎么|如何|Excel|PMI|一键/.test(text)) return 'tutorial'
  if (/销售价格|价格调整|价格通告|批复|行政许可|通告/.test(item.title)) return 'routine'
  // 标题本身就是标准/政策信号时先判为政策标准，避免正文里的“会议”“举行”把它误降为宣传稿。
  if (POLICY_TITLE_SIGNAL.test(item.title)) return 'policy'
  if (/喜报|斩获|荣获|获评|入选|参展|参加|出席|亮相|举办|论坛|峰会|会议|签约|战略合作|签署|获奖|大赛|一等奖|二等奖|三等奖|表彰|荣誉|成果丰硕|成效显著|圆满|收官|喜讯|捷报|攻坚战|全力保障|全力护航|积极应对|打响/.test(text)) return 'marketing'
  if (/国家标准|行业标准|标准体系|标准发布|发布标准|通过审查|政策|规划印发|规划发布|发展改革委|国家能源局|条例|法规|白皮书/.test(text)) return 'policy'
  if (/事故|泄漏|爆炸|抢险|防汛|火灾|隐患|应急响应|应急救援/.test(text)) return 'safety'
  if (/开工|投产|建成|贯通|试运|接驳|竣工|验收|并网|扩建|改造/.test(text)) return 'project'
  return 'news'
}

/** 各内容体裁对重要度的加减分。 */
const KIND_DELTA = { tutorial: -22, marketing: -14, routine: -6, policy: 10, safety: 10, project: 6, news: 0 }

/**
 * 重要度打分：基础分 + 类别分 + 一手信源加分 + 高价值关键词 + 时效 + 体裁调整 + AI 组合加分；
 * 结果限制在 0–100，教程与营销稿不会进入 75 分以上的精选。
 */
function scoreItem(item, category, cfg, source, now, domains = []) {
  const boost = cfg.scoreBoosts
  let score = 45 + category.baseScore + (source?.official ? boost.officialFirstParty : 0)
  let keywordHits = 0
  for (const keyword of boost.highValueKeywords) {
    if (item.title.includes(keyword)) keywordHits += 1
  }
  score += Math.min(boost.maxKeywordBoost, keywordHits * boost.perKeyword)
  const ageDays = (now - Date.parse(`${item.publishedAt}T00:00:00+08:00`)) / 86_400_000
  if (ageDays <= 7) score += boost.recent7Days
  else if (ageDays <= 30) score += boost.recent30Days
  score += KIND_DELTA[contentKind(item)] ?? 0
  // AI 与 CAD / GIS / 油气组合是本站的核心主题，命中时小幅加分。
  if (domains.includes('ai') && (domains.includes('cad') || domains.includes('gis') || domains.includes('oilgas'))) {
    score += 4
  }
  return Math.max(0, Math.min(100, Math.round(score)))
}

/** 为缺少摘要的靠前条目补取文章页 meta description；失败则保持空摘要。 */
async function enrichSummary(items, cfg) {
  let count = 0
  const disabled = new Set(cfg.sources.filter((source) => source.noEnrich).map((source) => source.id))
  for (const item of items) {
    if (count >= cfg.collect.enrichTop) break
    if (item.summary || disabled.has(item.sourceId)) continue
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

/** 主流程：采集 → 去重 → 过滤 → 分类打分 → 补摘要 → 排序 → 写文件。 */
async function main() {
  const cfg = await loadConfig()
  const now = Date.now()

  const raw = []
  for (const source of cfg.sources) {
    const items = await collectSource(source, cfg)
    console.log(`[collect] ${source.name}: ${items.length} 条`)
    raw.push(...items)
  }

  // 同一 URL 在多信源重复出现时只保留一份，优先保留带摘要的那份。
  const byUrl = new Map()
  for (const item of raw) {
    const existing = byUrl.get(item.url)
    if (!existing || (!existing.summary && item.summary)) byUrl.set(item.url, item)
  }

  const sourceById = new Map(cfg.sources.map((source) => [source.id, source]))
  const items = []
  for (const item of byUrl.values()) {
    if (!keepItem(item, cfg, now)) continue
    const { category, domains } = classify(item, cfg)
    const source = sourceById.get(item.sourceId)
    const text = `${item.title} ${item.summary}`
    // AI 类内容只保留与 CAD、GIS、油气或具体行业组合的条目；纯 AI 资讯不入库。
    const combined =
      domains.some((key) => key === 'oilgas' || key === 'cad' || key === 'gis') ||
      cfg.comboKeywords.some((keyword) => text.includes(keyword))
    if ((source?.aiOnly || domains.includes('ai')) && !combined) continue
    items.push({
      id: item.url.match(/([a-zA-Z0-9_-]+?)(?:\.html?)?$/)?.[1] ?? item.url,
      title: item.title,
      summary: item.summary,
      source: item.source,
      sourceId: item.sourceId,
      category: category.name,
      categoryKey: category.key,
      domains,
      publishedAt: item.publishedAt,
      time: item.time ?? '',
      url: item.url,
      score: scoreItem(item, category, cfg, source, now, domains),
    })
  }

  // 同一标题多家转载时只留一条（优先分数高、带摘要的一条），避免重复占位。
  const byTitle = new Map()
  for (const item of items) {
    const key = item.title.replace(/\s+/g, '').toLowerCase()
    const existing = byTitle.get(key)
    if (!existing || item.score > existing.score || (item.score === existing.score && !existing.summary && item.summary)) {
      byTitle.set(key, item)
    }
  }

  const unique = [...byTitle.values()]
  unique.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.score - a.score || a.url.localeCompare(b.url))
  const limited = unique.slice(0, cfg.collect.maxItems)
  if (!noEnrich) await enrichSummary(limited, cfg)

  const byCategory = {}
  for (const item of limited) byCategory[item.category] = (byCategory[item.category] ?? 0) + 1
  // sourceId 只用于补摘要时判断信源是否禁用补全，写盘前移除，保持数据格式稳定。
  const outputItems = limited.map(({ sourceId, ...rest }) => rest)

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
    items: outputItems,
  }

  await mkdir(path.dirname(outFile), { recursive: true })
  await writeFile(outFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  console.log(`[done] 写入 ${outFile}，共 ${limited.length} 条（原始去重 ${byUrl.size} 条）`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
