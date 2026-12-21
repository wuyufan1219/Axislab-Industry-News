#!/usr/bin/env node
/**
 * 管道行业观察 · 外站数据采集脚本（AIHOT 模型榜与重置监控）。
 *
 * 职责：直接读取 aihot.news 公开页面，解析模型榜（综合与四个分类榜）与 Codex 额度重置监控，
 *      生成 data/models.json 与 data/reset.json，供本站「模型榜」「重置监控」页面展示。
 * 非职责：不抓取登录态内容；页面展示时注明数据来自 AIHOT 并附原文链接。
 * 数据来源：
 *   模型榜：https://aihot.news/leaderboard（HTML 表格含评测覆盖与价格）与各分类页、对应 .md 说明
 *   重置监控：https://aihot.news/codex-reset.md、https://aihot.news/codex-reset（统计与历史日历）
 */
import { writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outArgIndex = process.argv.indexOf('--out-dir')
const outDir = outArgIndex >= 0 ? path.resolve(process.argv[outArgIndex + 1]) : path.join(root, 'data')
const USER_AGENT = 'Axislab-Industry-News/1.0 (+https://github.com/wuyufan1219/Axislab-Industry-News)'

/** 模型榜的五个榜单：综合与四个分类，均从 aihot.news 公开页面采集。 */
const BOARDS = [
  { key: 'general', label: '综合', page: 'https://aihot.news/leaderboard', md: 'https://aihot.news/leaderboard.md' },
  { key: 'coding', label: '编程', page: 'https://aihot.news/leaderboard/category/coding', md: 'https://aihot.news/leaderboard/category/coding.md' },
  { key: 'reasoning', label: '科研', page: 'https://aihot.news/leaderboard/category/reasoning', md: 'https://aihot.news/leaderboard/category/reasoning.md' },
  { key: 'professional', label: '专业办公', page: 'https://aihot.news/leaderboard/category/professional', md: 'https://aihot.news/leaderboard/category/professional.md' },
  { key: 'knowledge', label: '知识问答', page: 'https://aihot.news/leaderboard/category/knowledge', md: 'https://aihot.news/leaderboard/category/knowledge.md' },
]

/** 发起一次 GET，超时或非 2xx 抛出，由主流程按来源分别容错。 */
async function fetchText(url, accept) {
  const response = await fetch(url, {
    headers: { 'user-agent': USER_AGENT, accept },
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} ${url}`)
  return await response.text()
}

/** 解码 HTML/Markdown 中常见的实体，避免名称里带转义字符。 */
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

/** 解析榜单 Markdown 的说明信息（标题、更新、评测来源、说明段、暂不排名表）。 */
function parseBoardMarkdown(md) {
  const lines = md.split(/\r?\n/)
  const title = lines.find((line) => line.startsWith('# '))?.replace(/^#\s*/, '').trim() ?? ''
  const updatedAt = md.match(/-\s*更新：\s*([^\n（(]+)/)?.[1]?.trim() ?? ''
  const evaluation = md.match(/-\s*评测：\s*([^\n]+)/)?.[1]?.trim() ?? ''
  const summary =
    md
      .split(/\n\n/)
      .map((block) => block.trim())
      .find((block) => block.includes('AIHOT 评分') && !block.startsWith('|') && !block.startsWith('#')) ?? ''

  const unranked = []
  const sectionStart = lines.findIndex((line) => line.startsWith('## 有成绩、暂不排名'))
  if (sectionStart >= 0) {
    for (const line of lines.slice(sectionStart + 1)) {
      if (line.startsWith('## ')) break
      if (!line.startsWith('|')) continue
      const cells = line.split('|').slice(1, -1).map((cell) => cell.trim())
      if (!cells.length || /^-+$/.test(cells[0]) || cells[0] === '模型') continue
      const link = (cells[0] ?? '').match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/)
      if (!link) continue
      const score = Number(cells[2])
      unranked.push({
        name: decodeEntities(link[1]),
        url: link[2],
        vendor: decodeEntities(cells[1] ?? ''),
        score: Number.isFinite(score) ? score : null,
        reason: cells[3] ?? '',
      })
    }
  }
  return { title, updatedAt, evaluation, summary, unranked }
}

/**
 * 解析模型榜 HTML 表格：每行是一个 <tr data-slug="...">。
 * 字段：名次、模型名与链接、厂商、上线日期、评测数、覆盖率、缓存命中价、输入价、输出价、AIHOT 评分、是否开源权重。
 * 只解析文本可直接读取的单元格；缺失字段留空字符串，页面以「—」显示。
 */
function parseLeaderboardHtml(html) {
  const rows = []
  for (const segment of String(html ?? '').split('<tr data-slug="').slice(1)) {
    const chunk = segment.split('</tr>')[0]
    const slug = segment.slice(0, segment.indexOf('"'))
    const rankText = chunk.match(/<span class="mono[^"]*">\s*(\d+)\s*<\/span>/)?.[1]
    const nameMatch = chunk.match(/<a href="(\/leaderboard\/[^"?]+)[^"]*"[^>]*>\s*<strong[^>]*>([^<]+)<\/strong>/)
    if (!rankText || !nameMatch) continue
    const vendor = chunk.match(/<small class="hidden[^"]*side:block">([^<]+)<\/small>/)?.[1] ?? ''
    const releaseDate = chunk.match(/<time date[tT]ime="([^"]+)"/)?.[1] ?? ''
    const evalCount = chunk.match(/<span class="num block[^"]*">([^<]+)<\/span>/)?.[1]?.trim() ?? ''
    const coverage = chunk.match(/覆盖\s*([^<]+)</)?.[1]?.trim() ?? ''
    const scoreText = chunk.match(/AIHOT 评分 ([0-9.]+)/)?.[1] ?? chunk.match(/<strong class="mono[^"]*">\s*([0-9.]+)\s*<\/strong>/)?.[1]
    const score = Number(scoreText)
    const prices = [...chunk.matchAll(/<td class="mono hidden[^"]*"[^>]*>([^<]+)<\/td>/g)].map((match) => match[1].trim())
    rows.push({
      rank: Number(rankText),
      slug,
      name: decodeEntities(nameMatch[2]).trim(),
      url: `https://aihot.news${nameMatch[1]}`,
      vendor: decodeEntities(vendor).trim(),
      releaseDate,
      evalCount,
      coverage: coverage ? `覆盖 ${coverage}` : '',
      cachePrice: prices[0] ?? '',
      inputPrice: prices[1] ?? '',
      outputPrice: prices[2] ?? '',
      score: Number.isFinite(score) ? score : null,
      openSource: chunk.includes('开源权重'),
    })
  }
  return rows
}

/**
 * 解析重置监控 Markdown：核对时间、提示、待生效预告与最近 7 天记录。
 * 每条记录以「- 【类型】标题」开头，缩进行是细节字段；细节含链接时拆出 link。
 */
function parseResetMarkdown(md) {
  const lines = md.split(/\r?\n/)
  const title = lines.find((line) => line.startsWith('# '))?.replace(/^#\s*/, '').trim() ?? ''
  const checkedAt = md.match(/最近一次完整核对：\s*北京时间\s*([0-9-]+\s+[0-9:]+)/)?.[1]?.trim() ?? ''
  const notice = md.match(/(监控数据可能有延迟[^。]*。)/)?.[1]?.trim() ?? ''

  const section = (heading) => {
    const start = lines.findIndex((line) => line.startsWith(`## ${heading}`))
    if (start < 0) return []
    const rest = lines.slice(start + 1)
    const end = rest.findIndex((line) => line.startsWith('## '))
    return (end < 0 ? rest : rest.slice(0, end)).filter((line) => line.trim() && !line.startsWith('[') && !line.startsWith('［'))
  }

  const pending = section('正在等待生效的预告')
    .map((line) => line.replace(/^-\s*/, '').trim())
    .filter(Boolean)

  const records = []
  for (const line of section('最近 7 天')) {
    const head = line.match(/^-\s*【([^】]+)】\s*(.+)$/)
    if (head) {
      records.push({ kind: head[1].trim(), title: head[2].trim(), details: [] })
      continue
    }
    const detail = line.match(/^\s+(.+)$/)
    if (detail && records.length) {
      const text = detail[1].trim()
      const urlMatch = text.match(/(https?:\/\/\S+)/)
      const withoutUrl = urlMatch ? text.replace(urlMatch[1], '').trim() : text
      const pair = withoutUrl.match(/^([^：:]{1,20})[：:]\s*(.*)$/)
      records[records.length - 1].details.push({
        label: pair ? pair[1].trim() : '',
        value: pair ? pair[2].trim() : withoutUrl,
        link: urlMatch ? urlMatch[1] : '',
      })
    }
  }
  return { title, checkedAt, notice, pending, records }
}

/**
 * 解析重置监控页 HTML：
 * - 统计 dl（近 90 天额度重置 / 发重置卡 / 通常间隔 / 上次额度重置）
 * - 历史日历链接 /codex-reset/history/YYYY-MM-DD（noscript 中的全部有记录日期）
 */
function parseResetHtml(html) {
  const source = String(html ?? '')
  const stats = {}
  for (const match of source.matchAll(/<dt[^>]*>([^<]+)<\/dt>\s*<dd[^>]*>([^<]+)<\/dd>/g)) {
    const key = decodeEntities(match[1]).trim()
    const value = decodeEntities(match[2]).trim()
    if (key === '近 90 天额度重置') stats.resets90d = value
    else if (key === '近 90 天发重置卡') stats.cards90d = value
    else if (key === '通常间隔') stats.interval = value
    else if (key === '上次额度重置') stats.lastReset = value
  }
  const dates = [...new Set([...source.matchAll(/\/codex-reset\/history\/(\d{4}-\d{2}-\d{2})/g)].map((match) => match[1]))]
  dates.sort((a, b) => b.localeCompare(a))
  return { stats, calendarDates: dates }
}

/** 主流程：采集五个模型榜与重置监控，任一失败保留旧文件并记录警告。 */
async function main() {
  const now = new Date().toISOString()
  await mkdir(outDir, { recursive: true })
  let failures = 0

  try {
    const boards = []
    let generalMeta = { updatedAt: '', evaluation: '', summary: '' }
    let generalUnranked = []
    for (const board of BOARDS) {
      const [html, md] = await Promise.all([
        fetchText(board.page, 'text/html'),
        fetchText(board.md, 'text/markdown,text/plain'),
      ])
      const meta = parseBoardMarkdown(md)
      const items = parseLeaderboardHtml(html)
      if (!items.length) throw new Error(`${board.label}榜未解析到模型行`)
      if (board.key === 'general') {
        generalMeta = meta
        generalUnranked = meta.unranked
      }
      boards.push({
        key: board.key,
        label: board.label,
        title: meta.title,
        url: board.page,
        evaluation: meta.evaluation,
        summary: meta.summary,
        updatedAt: meta.updatedAt,
        items,
      })
      console.log(`[models] ${board.label}榜 ${items.length} 个模型`)
    }
    const general = boards[0]
    const payload = {
      source: { name: 'AIHOT 模型榜', url: general.url, markdown: 'https://aihot.news/leaderboard.md' },
      collectedAt: now,
      title: general.title,
      updatedAt: general.updatedAt || generalMeta.updatedAt,
      evaluation: general.evaluation,
      summary: general.summary,
      stats: { ranked: general.items.length, unranked: generalUnranked.length },
      items: general.items,
      unranked: generalUnranked,
      boards,
    }
    await writeFile(path.join(outDir, 'models.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
    console.log(`[models] 综合榜 ${general.items.length} 个模型，暂不排名 ${generalUnranked.length} 个`)
  } catch (error) {
    failures += 1
    console.warn(`[warn] 模型榜采集失败，保留原有文件：${error.message}`)
  }

  try {
    const md = await fetchText('https://aihot.news/codex-reset.md', 'text/markdown,text/plain')
    const parsed = parseResetMarkdown(md)
    let htmlParsed = { stats: {}, calendarDates: [] }
    try {
      const html = await fetchText('https://aihot.news/codex-reset', 'text/html')
      htmlParsed = parseResetHtml(html)
    } catch (error) {
      console.warn(`[warn] 重置监控统计补充失败：${error.message}`)
    }
    const payload = {
      source: { name: 'AIHOT 重置监控', url: 'https://aihot.news/codex-reset', markdown: 'https://aihot.news/codex-reset.md' },
      collectedAt: now,
      title: parsed.title,
      checkedAt: parsed.checkedAt,
      notice: parsed.notice,
      stats: htmlParsed.stats,
      calendarDates: htmlParsed.calendarDates,
      pending: parsed.pending,
      records: parsed.records,
    }
    await writeFile(path.join(outDir, 'reset.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
    console.log(
      `[reset] 统计 ${Object.keys(htmlParsed.stats).length} 项，日历 ${htmlParsed.calendarDates.length} 天，近 7 天记录 ${parsed.records.length} 条`,
    )
  } catch (error) {
    failures += 1
    console.warn(`[warn] 重置监控采集失败，保留原有文件：${error.message}`)
  }

  if (failures === 2) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
