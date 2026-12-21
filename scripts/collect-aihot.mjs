#!/usr/bin/env node
/**
 * 管道行业观察 · 外站数据采集脚本（AIHOT 模型榜与重置监控）。
 *
 * 职责：直接读取 aihot.news 公开提供的 Markdown 镜像与页面统计（模型榜、Codex 额度重置监控），
 *      解析为 data/models.json 与 data/reset.json，供本站「模型榜」「重置监控」页面展示。
 * 非职责：不抓取登录态内容、不做跨站自动操作；页面展示时注明数据来自 AIHOT 并附原文链接。
 * 数据来源：https://aihot.news/leaderboard.md、https://aihot.news/codex-reset.md、https://aihot.news/codex-reset
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outArgIndex = process.argv.indexOf('--out-dir')
const outDir = outArgIndex >= 0 ? path.resolve(process.argv[outArgIndex + 1]) : path.join(root, 'data')
const USER_AGENT = 'Axislab-Industry-News/1.0 (+https://github.com/wuyufan1219/Axislab-Industry-News)'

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

/** 解码 Markdown/HTML 中常见的实体，避免名称里带转义字符。 */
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

/**
 * 解析模型榜 Markdown。
 * 结构固定为：标题、更新/评测行、说明段、`## 排名` 表格、`## 有成绩、暂不排名` 表格、`## 其他榜单`。
 * 只取主榜（带名次）与暂不排名两张表，其余榜单仅保留链接文字。
 */
function parseLeaderboard(md) {
  const lines = md.split(/\r?\n/)
  const title = lines.find((line) => line.startsWith('# '))?.replace(/^#\s*/, '').trim() ?? ''
  const updatedAt = md.match(/-\s*更新：\s*([^\n（(]+)/)?.[1]?.trim() ?? ''
  const evaluation = md.match(/-\s*评测：\s*([^\n]+)/)?.[1]?.trim() ?? ''
  const summary = md
    .split(/\n\n/)
    .map((block) => block.trim())
    .find((block) => block.startsWith('只用第三方评测机构')) ?? ''

  const section = (heading) => {
    const start = lines.findIndex((line) => line.startsWith(`## ${heading}`))
    if (start < 0) return []
    const rest = lines.slice(start + 1)
    const end = rest.findIndex((line) => line.startsWith('## '))
    return end < 0 ? rest : rest.slice(0, end)
  }

  const parseTable = (sectionLines, ranked) => {
    const rows = []
    for (const line of sectionLines) {
      if (!line.startsWith('|')) continue
      const cells = line.split('|').slice(1, -1).map((cell) => cell.trim())
      if (!cells.length || /^-+$/.test(cells[0]) || cells[0] === '名次' || cells[0] === '模型') continue
      const modelCell = cells[ranked ? 1 : 0] ?? ''
      const link = modelCell.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/)
      if (!link) continue
      if (ranked) {
        const score = Number(cells[3])
        rows.push({
          rank: Number(cells[0]),
          name: decodeEntities(link[1]),
          url: link[2],
          vendor: decodeEntities(cells[2] ?? ''),
          score: Number.isFinite(score) ? score : null,
          releaseDate: cells[4] ?? '',
          price: cells[5] ?? '',
        })
      } else {
        const score = Number(cells[2])
        rows.push({
          name: decodeEntities(link[1]),
          url: link[2],
          vendor: decodeEntities(cells[1] ?? ''),
          score: Number.isFinite(score) ? score : null,
          reason: cells[3] ?? '',
        })
      }
    }
    return rows
  }

  const rankedSection = section('排名')
  const unrankedSection = section('有成绩、暂不排名')
  return {
    title,
    updatedAt,
    evaluation,
    summary,
    ranked: parseTable(rankedSection, true),
    unranked: parseTable(unrankedSection, false),
  }
}

/**
 * 解析重置监控 Markdown。
 * 读取核对时间、待生效预告与最近 7 天记录；每条记录以「- 【类型】标题」开头，缩进行是细节字段，
 * 细节中若含链接则拆出 link 字段，便于页面判定点击跳转。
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
 * 解析重置监控页 HTML 中的统计 dl（近 90 天额度重置/发重置卡/通常间隔/上次额度重置）。
 * HTML 只作为 md 的补充来源，解析不到时返回空对象并在页面隐藏对应卡片。
 */
function parseResetHtmlStats(html) {
  const stats = {}
  const pairPattern = /<dt[^>]*>([^<]+)<\/dt>\s*<dd[^>]*>([^<]+)<\/dd>/g
  for (const match of String(html ?? '').matchAll(pairPattern)) {
    const key = decodeEntities(match[1]).trim()
    const value = decodeEntities(match[2]).trim()
    if (key === '近 90 天额度重置') stats.resets90d = value
    else if (key === '近 90 天发重置卡') stats.cards90d = value
    else if (key === '通常间隔') stats.interval = value
    else if (key === '上次额度重置') stats.lastReset = value
  }
  const lastResetDate = String(html ?? '').match(/上一次额度重置在\s*(\d{4}-\d{2}-\d{2})/)?.[1] ?? ''
  if (lastResetDate) stats.lastResetDate = lastResetDate
  return stats
}

/** 主流程：分别抓取模型榜与重置监控，任一失败保留旧文件并记录警告。 */
async function main() {
  const now = new Date().toISOString()
  await mkdir(outDir, { recursive: true })
  let failures = 0

  try {
    const md = await fetchText('https://aihot.news/leaderboard.md', 'text/markdown,text/plain')
    const parsed = parseLeaderboard(md)
    if (!parsed.ranked.length) throw new Error('未解析到模型榜排名')
    const payload = {
      source: { name: 'AIHOT 模型榜', url: 'https://aihot.news/leaderboard', markdown: 'https://aihot.news/leaderboard.md' },
      collectedAt: now,
      title: parsed.title,
      updatedAt: parsed.updatedAt,
      evaluation: parsed.evaluation,
      summary: parsed.summary,
      stats: { ranked: parsed.ranked.length, unranked: parsed.unranked.length },
      items: parsed.ranked,
      unranked: parsed.unranked,
    }
    await writeFile(path.join(outDir, 'models.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
    console.log(`[models] ${parsed.ranked.length} 个排名模型，${parsed.unranked.length} 个暂不排名模型`)
  } catch (error) {
    failures += 1
    console.warn(`[warn] 模型榜采集失败，保留原有文件：${error.message}`)
  }

  try {
    const md = await fetchText('https://aihot.news/codex-reset.md', 'text/markdown,text/plain')
    const parsed = parseResetMarkdown(md)
    let htmlStats = {}
    try {
      const html = await fetchText('https://aihot.news/codex-reset', 'text/html')
      htmlStats = parseResetHtmlStats(html)
    } catch (error) {
      console.warn(`[warn] 重置监控统计补充失败：${error.message}`)
    }
    const payload = {
      source: { name: 'AIHOT 重置监控', url: 'https://aihot.news/codex-reset', markdown: 'https://aihot.news/codex-reset.md' },
      collectedAt: now,
      title: parsed.title,
      checkedAt: parsed.checkedAt,
      notice: parsed.notice,
      stats: htmlStats,
      pending: parsed.pending,
      records: parsed.records,
    }
    await writeFile(path.join(outDir, 'reset.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
    console.log(`[reset] 统计 ${Object.keys(htmlStats).length} 项，待生效 ${parsed.pending.length} 条，近 7 天记录 ${parsed.records.length} 条`)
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
