/**
 * 管道行业观察 · 前端单页应用。
 * 职责：读取 data/news.json、data/models.json、data/reset.json，渲染侧栏导航下的八个视图：
 *      精选 / 全部动态 / 热点榜 / 行业日报 / 主题 / 收藏 / 模型榜 / 重置监控；
 *      支持领域筛选（油气、CAD、GIS、AI 等）、关键词搜索与本地收藏（localStorage）。
 * 非职责：不在前端抓取第三方站点；数据由 scripts/collect.mjs 与 scripts/collect-aihot.mjs 生成。
 * 路由：hash 路由（#/all、#/all/oilgas、#/selected、#/hot、#/daily、#/topics、#/favorites、#/models、#/reset）。
 */
const state = {
  data: null,
  models: null,
  reset: null,
  route: 'all',
  tab: 'all',
  keyword: '',
  modelKeyword: '',
  favs: new Set(),
}

const FAV_KEY = 'pipeline-news-favorites'
/** 精选门槛：与采集脚本的 0–100 重要度对齐，达到该分数的条目进入「精选」。 */
const SELECTED_FLOOR = 75

const NAV = [
  { id: 'selected', label: '精选', icon: 'star' },
  { id: 'all', label: '全部动态', icon: 'list' },
  { id: 'hot', label: '热点榜', icon: 'flame' },
  { id: 'daily', label: '行业日报', icon: 'calendar' },
  { id: 'topics', label: '主题', icon: 'grid' },
  { id: 'favorites', label: '收藏', icon: 'bookmark' },
  { id: 'models', label: '模型榜', icon: 'chart' },
  { id: 'reset', label: '重置监控', icon: 'refresh' },
]

/** 全部动态与精选视图顶部的领域筛选标签。 */
const TABS = [
  { key: 'all', label: '全部' },
  { key: 'oilgas', label: '油气' },
  { key: 'cad', label: 'CAD' },
  { key: 'gis', label: 'GIS' },
  { key: 'ai', label: 'AI' },
  { key: 'tech', label: '科技' },
  { key: 'policy', label: '政策' },
  { key: 'safety', label: '安全' },
]

/** 侧栏图标：统一 16px 线性 SVG，aria-hidden 由外层按钮语义承担。 */
const ICONS = {
  star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1.1 5.9L12 16.9 6.7 19.7l1.1-5.9L3.5 9.7l5.9-.8z"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  flame: '<path d="M12 3c1.5 3.5 4.5 5.2 4.5 9a4.5 4.5 0 01-9 0c0-1.8.8-3.2 1.8-4.4.4 1.2 1 1.9 1.9 2.4C11 8 11 5.5 12 3z"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1"/>',
  bookmark: '<path d="M6.5 4h11v16l-5.5-3.8L6.5 20z"/>',
  chart: '<path d="M4 20h16M7 16v-5M12 16V7M17 16v-8"/>',
  refresh: '<path d="M20 12a8 8 0 10-2.4 5.7"/><path d="M20 5v4h-4"/>',
}

/** 转义插入 HTML 的文本，避免信源标题与外部数据中的特殊字符破坏页面结构。 */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 只允许 http(s) 链接进入 href。 */
function safeUrl(value) {
  try {
    const url = new URL(value, location.href)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '#'
  } catch {
    return '#'
  }
}

/** 把 yyyy-MM-dd 显示为「12月21日 星期一」；星期按 UTC 日期分量计算，避免浏览器时区造成跨日错位。 */
function dayLabel(publishedAt) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(publishedAt ?? '')
  if (!match) return publishedAt || '日期未知'
  const weekdayIndex = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay()
  return `${Number(match[2])}月${Number(match[3])}日 星期${'日一二三四五六'[weekdayIndex]}`
}

/** 侧栏图标 HTML。 */
function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ''}</svg>`
}

/** 收藏按钮 HTML；aria-pressed 供样式与读屏识别当前状态。 */
function favButton(item) {
  const pressed = state.favs.has(item.id)
  return (
    `<button type="button" class="fav" data-fav="${escapeHtml(item.id)}" aria-pressed="${pressed}" ` +
    `aria-label="${pressed ? '取消收藏' : '收藏'}：${escapeHtml(item.title)}">` +
    `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS.bookmark}</svg>` +
    '</button>'
  )
}

/** 由 domains 推导组合标签（AI + CAD、AI + GIS、AI + 油气），没有组合时返回空串。 */
function comboLabel(item) {
  const domains = item.domains ?? []
  if (domains.includes('ai') && domains.includes('cad')) return 'AI + CAD'
  if (domains.includes('ai') && domains.includes('gis')) return 'AI + GIS'
  if (domains.includes('ai') && domains.includes('oilgas')) return 'AI + 油气'
  return ''
}

/** 判断条目是否命中某个领域标签：主分类或 domains 任一命中即可（让 AI + GIS 同时出现在 GIS 与 AI 下）。 */
function matchesTab(item, tabKey) {
  if (tabKey === 'all') return true
  return item.categoryKey === tabKey || (item.domains ?? []).includes(tabKey)
}

/** 从 localStorage 读取收藏 id 集合；格式异常或不可用时返回空集合。 */
function loadFavs() {
  try {
    const parsed = JSON.parse(localStorage.getItem(FAV_KEY) ?? '[]')
    return new Set(Array.isArray(parsed) ? parsed.map(String) : [])
  } catch {
    return new Set()
  }
}

/** 写入收藏 id 集合；存储不可用时静默忽略，不影响页面浏览。 */
function saveFavs() {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify([...state.favs]))
  } catch {
    /* 本地存储禁用时收藏只在当前页面会话内生效 */
  }
}

/** 解析 hash 路由：#/all、#/all/<tab>、#/selected、#/hot 等。 */
function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '')
  const [name, sub = ''] = raw.split('/')
  const known = NAV.some((entry) => entry.id === name)
  return { name: known ? name : 'all', sub: sub.toLowerCase() }
}

/** 更新时间线/列表排序：日期倒序，其次有发布时刻的按时间倒序，再次重要度倒序。 */
function sortFeed(items) {
  return [...items].sort(
    (a, b) =>
      b.publishedAt.localeCompare(a.publishedAt) ||
      (b.time || '').localeCompare(a.time || '') ||
      b.score - a.score,
  )
}

/** 按关键词过滤条目（标题、摘要、来源、分类）。 */
function byKeyword(items, keyword) {
  const text = keyword.trim().toLowerCase()
  if (!text) return items
  return items.filter((item) =>
    `${item.title} ${item.summary} ${item.source} ${item.category}`.toLowerCase().includes(text),
  )
}

/** 把条目按发布日期分组，保持传入顺序。 */
function groupByDay(items) {
  const groups = new Map()
  for (const item of items) {
    if (!groups.has(item.publishedAt)) groups.set(item.publishedAt, [])
    groups.get(item.publishedAt).push(item)
  }
  return [...groups.entries()]
}

/** 单条时间线条目的 HTML：左侧时刻与圆点，右侧内容卡片。 */
function entryHtml(item) {
  const combo = comboLabel(item)
  const picked = item.score >= SELECTED_FLOOR ? '<span class="tag tag-picked">精选</span>' : ''
  const comboTag = combo ? `<span class="tag tag-combo">${escapeHtml(combo)}</span>` : ''
  const summary = item.summary ? `<p class="entry-summary">${escapeHtml(item.summary)}</p>` : ''
  return (
    '<li><article class="entry">' +
    `<div class="entry-rail"><time class="entry-time" datetime="${escapeHtml(item.publishedAt)}">${escapeHtml(item.time || '')}</time></div>` +
    '<span class="entry-marker" aria-hidden="true"></span>' +
    '<div class="entry-card">' +
    '<div class="entry-top">' +
    `<span class="entry-source">${escapeHtml(item.source)}</span>${picked}` +
    `<span class="entry-score">重要度 ${escapeHtml(item.score)}</span>` +
    favButton(item) +
    '</div>' +
    `<h3 class="entry-title"><a href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a></h3>` +
    summary +
    '<div class="entry-foot">' +
    `<span class="tag">${escapeHtml(item.category)}</span>${comboTag}` +
    `<a class="entry-origin" href="${safeUrl(item.url)}" target="_blank" rel="noopener">阅读原文</a>` +
    '</div>' +
    '</div>' +
    '</article></li>'
  )
}

/** 时间线列表 HTML：按日分组，没有条目时显示空状态。 */
function timelineHtml(items) {
  if (!items.length) return '<p class="empty">没有匹配的信息。</p>'
  return groupByDay(items)
    .map(
      ([day, rows]) =>
        '<section class="day" aria-label="' +
        escapeHtml(dayLabel(day)) +
        '">' +
        `<div class="day-head"><h2 class="day-title"><time datetime="${escapeHtml(day)}">${escapeHtml(dayLabel(day))}</time></h2><span class="day-count">${rows.length} 条</span></div>` +
        `<ol class="timeline">${rows.map(entryHtml).join('')}</ol>` +
        '</section>',
    )
    .join('')
}

/** 顶部领域标签按钮 HTML。 */
function tabsHtml(active) {
  return TABS.map(
    (tab) =>
      `<button type="button" class="tab" role="tab" data-tab="${tab.key}" aria-selected="${tab.key === active}">${escapeHtml(tab.label)}</button>`,
  ).join('')
}

/** 渲染侧栏导航与当前激活项。 */
function renderNav(active) {
  const nav = document.getElementById('side-nav')
  nav.innerHTML = NAV.map((entry) => {
    const current = entry.id === active
    return (
      `<a class="nav-item${current ? ' active' : ''}" href="#/${entry.id}"${current ? ' aria-current="page"' : ''}>` +
      `${icon(entry.icon)}<span>${escapeHtml(entry.label)}</span></a>`
    )
  }).join('')
}

/** 精选 / 全部动态 / 收藏视图共用的头部（标题 + 领域标签 + 搜索框）。 */
function feedHeaderHtml(title, withTabs) {
  const tabs = withTabs
    ? `<div class="tabs" role="tablist" aria-label="按领域筛选">${tabsHtml(state.tab)}</div>`
    : '<div></div>'
  return (
    '<div class="page-head">' +
    `<h1 class="page-title">${escapeHtml(title)}</h1>` +
    '<div class="head-tools">' +
    tabs +
    '<label class="search-box"><span class="sr-only">搜索标题、摘要或来源</span>' +
    `<input id="feed-search" type="search" placeholder="搜索标题、摘要或来源" value="${escapeHtml(state.keyword)}" autocomplete="off"></label>` +
    '</div></div>'
  )
}

/** 「全部动态」「精选」「收藏」视图；返回后只重绘列表区域，避免搜索输入框失焦。 */
function renderFeedView(root, mode) {
  const all = state.data?.items ?? []
  let title = '全部行业动态'
  let withTabs = true
  if (mode === 'selected') title = '精选'
  else if (mode === 'favorites') {
    title = '收藏'
    withTabs = false
  } else if (mode === 'all' && state.tab !== 'all') {
    title = `${TABS.find((tab) => tab.key === state.tab)?.label ?? ''}动态`.trim()
  }

  /** 每次都从最新状态（收藏集合、标签、搜索词）取条目，避免收藏切换后列表仍用旧数据。 */
  const computeItems = () => {
    let base = all
    if (mode === 'selected') base = all.filter((item) => item.score >= SELECTED_FLOOR)
    else if (mode === 'favorites') base = all.filter((item) => state.favs.has(item.id))
    const tabbed = mode === 'favorites' ? base : base.filter((item) => matchesTab(item, state.tab))
    return sortFeed(byKeyword(tabbed, state.keyword))
  }

  /** 收藏视图为空时给出操作提示，其余视图统一使用时间线。 */
  const bodyHtml = () => {
    if (mode === 'favorites' && !all.some((item) => state.favs.has(item.id))) {
      return '<p class="empty">还没有收藏。条目右上角的书签按钮可以收藏到这里。</p>'
    }
    return timelineHtml(computeItems())
  }

  root.innerHTML = `${feedHeaderHtml(title, withTabs)}<div id="feed-body">${bodyHtml()}</div>`

  /** 当前视图的闭包状态可供后续筛选/搜索重绘。 */
  state.refreshFeed = () => {
    const body = document.getElementById('feed-body')
    if (body) body.innerHTML = bodyHtml()
  }
}

/** 热点榜：按重要度从高到低取前 30 条。 */
function renderHotView(root) {
  const top = [...(state.data?.items ?? [])]
    .sort((a, b) => b.score - a.score || b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, 30)
  const rows = top
    .map(
      (item, index) =>
        '<li class="hot-item">' +
        `<span class="hot-rank" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span>` +
        '<div class="hot-body">' +
        `<h2 class="hot-title"><a href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a></h2>` +
        `<div class="hot-meta"><span>${escapeHtml(item.category)}</span><span>${escapeHtml(item.source)}</span><span>${escapeHtml(item.publishedAt)}</span></div>` +
        '</div>' +
        '<div class="hot-side">' +
        `<span class="hot-score" aria-label="重要度 ${escapeHtml(item.score)}"><span class="meter" aria-hidden="true"><span style="width:${Math.max(0, Math.min(100, Number(item.score) || 0))}%"></span></span>重要度 ${escapeHtml(item.score)}</span>` +
        favButton(item) +
        '</div>' +
        '</li>',
    )
    .join('')
  root.innerHTML =
    '<div class="page-head"><h1 class="page-title">热点榜</h1><p class="page-sub">按重要度分数从高到低排列</p></div>' +
    (rows ? `<ol class="hot-list">${rows}</ol>` : '<p class="empty">暂时没有可排序的信息。</p>')
}

/** 行业日报：按日期汇编当天重要信息，不调用模型。 */
function renderDailyView(root) {
  const items = sortFeed(state.data?.items ?? [])
  const days = groupByDay(items).slice(0, 12)
  const html = days
    .map(([day, rows]) => {
      const top = [...rows].sort((a, b) => b.score - a.score).slice(0, 6)
      const list = top
        .map(
          (item, index) =>
            '<li class="daily-item">' +
            `<span class="daily-rank" aria-hidden="true">${index + 1}</span>` +
            `<div class="daily-body"><h3><a href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a></h3>` +
            `<p class="daily-meta"><span>${escapeHtml(item.category)}</span><span>${escapeHtml(item.source)}</span><span>重要度 ${escapeHtml(item.score)}</span></p></div>` +
            favButton(item) +
            '</li>',
        )
        .join('')
      return (
        `<section class="daily-day"><div class="day-head"><h2 class="day-title"><time datetime="${escapeHtml(day)}">${escapeHtml(dayLabel(day))}</time></h2><span class="day-count">共 ${rows.length} 条</span></div>` +
        `<ol class="daily-list">${list}</ol></section>`
      )
    })
    .join('')
  root.innerHTML =
    '<div class="page-head"><h1 class="page-title">行业日报</h1><p class="page-sub">按日期汇总当天的重要信息</p></div>' +
    (html || '<p class="empty">暂无信息。</p>')
}

/** 主题：按分类聚合，展示数量与最近三条标题。 */
function renderTopicsView(root) {
  const items = state.data?.items ?? []
  const groups = new Map()
  for (const item of items) {
    if (!groups.has(item.categoryKey)) groups.set(item.categoryKey, { name: item.category, items: [] })
    groups.get(item.categoryKey).items.push(item)
  }
  const cards = [...groups.entries()]
    .sort((a, b) => b[1].items.length - a[1].items.length)
    .map(([key, group]) => {
      const recent = sortFeed(group.items).slice(0, 3)
      const links = recent
        .map(
          (item) =>
            `<li><a href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a></li>`,
        )
        .join('')
      return (
        '<article class="topic-card">' +
        `<div class="topic-head"><h2><a href="#/all/${escapeHtml(key)}">${escapeHtml(group.name)}</a></h2><span class="topic-count">${group.items.length} 条</span></div>` +
        `<ul class="topic-list">${links}</ul>` +
        '</article>'
      )
    })
    .join('')
  root.innerHTML =
    '<div class="page-head"><h1 class="page-title">主题</h1><p class="page-sub">按领域分类查看最近的信息</p></div>' +
    `<div class="topic-grid">${cards}</div>`
}

/** 模型榜表格行与「暂不排名」列表的 HTML；随模型搜索框输入局部刷新。 */
function modelsBodyHtml() {
  const models = state.models
  if (!models) return '<p class="empty">模型榜数据暂未生成，请稍后刷新重试。</p>'
  const keyword = state.modelKeyword.trim().toLowerCase()
  const rows = (models.items ?? []).filter(
    (item) => !keyword || `${item.name} ${item.vendor}`.toLowerCase().includes(keyword),
  )
  const body = rows
    .map(
      (item) =>
        '<tr>' +
        `<td class="num">${String(item.rank).padStart(2, '0')}</td>` +
        `<td class="model-cell"><a href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.name)}</a></td>` +
        `<td>${escapeHtml(item.vendor)}</td>` +
        `<td class="num">${item.score === null ? '—' : escapeHtml(item.score.toFixed(1))}</td>` +
        `<td class="num">${escapeHtml(item.releaseDate)}</td>` +
        `<td class="price-cell">${escapeHtml(item.price)}</td>` +
        '</tr>',
    )
    .join('')
  const table = rows
    ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">AIHOT 大模型综合榜</caption>' +
      '<thead><tr><th scope="col">名次</th><th scope="col">模型</th><th scope="col">厂商</th><th scope="col">评分</th><th scope="col">上线日期</th><th scope="col">官方 API 价格（每百万 Token）</th></tr></thead>' +
      `<tbody>${body}</tbody></table></div>`
    : '<p class="empty">没有匹配的模型。</p>'
  const unranked = (models.unranked ?? [])
    .map(
      (item) =>
        '<li>' +
        `<a href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.name)}</a>` +
        `<span>${escapeHtml(item.vendor)}</span><span>评分 ${escapeHtml(item.score === null ? '—' : item.score.toFixed(1))}</span><span>${escapeHtml(item.reason)}</span>` +
        '</li>',
    )
    .join('')
  return (
    table +
    (unranked
      ? `<section class="unranked"><h2>有成绩、暂不排名</h2><ul class="unranked-list">${unranked}</ul></section>`
      : '')
  )
}

/** 模型榜视图：数据来自 aihot.news/leaderboard.md。 */
function renderModelsView(root) {
  const source = state.models?.source ?? { name: 'AIHOT 模型榜', url: 'https://aihot.news/leaderboard' }
  const updated = state.models?.updatedAt ? `，更新于 ${escapeHtml(state.models.updatedAt)}（北京时间）` : ''
  const evaluation = state.models?.evaluation ? `，${escapeHtml(state.models.evaluation)}` : ''
  root.innerHTML =
    '<div class="page-head"><h1 class="page-title">模型榜</h1>' +
    `<p class="source-note">数据来自 <a href="${safeUrl(source.url)}" target="_blank" rel="noopener">${escapeHtml(source.name)}</a>${updated}${evaluation}。评分不是正确率，相差不到 3 分时先后可能变化。</p>` +
    '<div class="head-tools"><div></div><label class="search-box"><span class="sr-only">搜索模型或厂商</span>' +
    `<input id="models-search" type="search" placeholder="搜索模型或厂商" value="${escapeHtml(state.modelKeyword)}" autocomplete="off"></label></div></div>` +
    `<div id="models-body">${modelsBodyHtml()}</div>`
}

/** 重置监控视图：数据来自 aihot.news/codex-reset.md 与 /codex-reset 页统计。 */
function renderResetView(root) {
  const reset = state.reset
  if (!reset) {
    root.innerHTML =
      '<div class="page-head"><h1 class="page-title">重置监控</h1></div><p class="empty">重置监控数据暂未生成，请稍后刷新重试。</p>'
    return
  }
  const source = reset.source ?? { name: 'AIHOT 重置监控', url: 'https://aihot.news/codex-reset' }
  const stats = reset.stats ?? {}
  const statRows = [
    ['resets90d', '近 90 天额度重置'],
    ['cards90d', '近 90 天发重置卡'],
    ['interval', '通常间隔'],
    ['lastReset', '上次额度重置'],
  ]
    .filter(([key]) => stats[key])
    .map(([key, label]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(stats[key])}</dd></div>`)
    .join('')
  const pending = (reset.pending ?? []).map((line) => `<li>${escapeHtml(line)}</li>`).join('')
  const records = (reset.records ?? [])
    .map((record) => {
      const details = (record.details ?? [])
        .map((detail) => {
          const label = detail.label ? `<span class="detail-label">${escapeHtml(detail.label)}</span>` : ''
          const link = detail.link
            ? ` <a href="${safeUrl(detail.link)}" target="_blank" rel="noopener">查看原帖</a>`
            : ''
          return `<li>${label}${escapeHtml(detail.value)}${link}</li>`
        })
        .join('')
      return (
        '<article class="record">' +
        `<div class="record-head"><span class="tag">${escapeHtml(record.kind)}</span><h3>${escapeHtml(record.title)}</h3></div>` +
        `<ul class="record-details">${details}</ul>` +
        '</article>'
      )
    })
    .join('')
  const checked = reset.checkedAt ? `，最近一次完整核对：北京时间 ${escapeHtml(reset.checkedAt)}` : ''
  const notice = reset.notice ? `。${escapeHtml(reset.notice)}` : ''
  root.innerHTML =
    '<div class="page-head"><h1 class="page-title">重置监控</h1>' +
    `<p class="source-note">数据来自 <a href="${safeUrl(source.url)}" target="_blank" rel="noopener">${escapeHtml(source.name)}</a>${checked}${notice}</p></div>` +
    (statRows ? `<dl class="stat-grid">${statRows}</dl>` : '') +
    '<section class="reset-section"><h2>正在等待生效的预告</h2>' +
    (pending ? `<ul class="pending-list">${pending}</ul>` : '<p class="empty">目前没有相关预告。</p>') +
    '</section>' +
    '<section class="reset-section"><h2>最近 7 天</h2>' +
    (records || '<p class="empty">最近 7 天没有记录。</p>') +
    '</section>'
}

/** 根据当前 hash 路由渲染视图；切换路由时重置该视图的搜索词。 */
function render() {
  const route = parseRoute()
  const changed = state.route !== route.name
  state.route = route.name
  if (changed) {
    state.keyword = ''
    state.modelKeyword = ''
  }
  if (route.name === 'all') state.tab = TABS.some((tab) => tab.key === route.sub) ? route.sub : 'all'
  renderNav(route.name)

  const root = document.getElementById('view-root')
  if (!root) return
  if (!state.data && route.name !== 'models' && route.name !== 'reset') {
    root.innerHTML =
      '<div class="page-head"><h1 class="page-title">行业情报</h1></div><p class="empty">数据加载失败，请稍后刷新重试。</p>'
    return
  }
  if (route.name === 'selected') renderFeedView(root, 'selected')
  else if (route.name === 'hot') renderHotView(root)
  else if (route.name === 'daily') renderDailyView(root)
  else if (route.name === 'topics') renderTopicsView(root)
  else if (route.name === 'favorites') renderFeedView(root, 'favorites')
  else if (route.name === 'models') renderModelsView(root)
  else if (route.name === 'reset') renderResetView(root)
  else renderFeedView(root, 'all')
}

/** 绑定全局事件：路由变化、标签切换、搜索输入、收藏按钮。 */
function bindEvents() {
  window.addEventListener('hashchange', () => {
    render()
    window.scrollTo(0, 0)
  })

  document.addEventListener('click', (event) => {
    const tabButton = event.target.closest('button[data-tab]')
    if (tabButton) {
      state.tab = tabButton.dataset.tab
      if (state.route === 'all') {
        const hash = state.tab === 'all' ? '#/all' : `#/all/${state.tab}`
        if (location.hash !== hash) location.hash = hash
        else render()
      } else {
        render()
      }
      return
    }
    const fav = event.target.closest('button[data-fav]')
    if (fav) {
      const id = fav.dataset.fav
      if (state.favs.has(id)) state.favs.delete(id)
      else state.favs.add(id)
      saveFavs()
      for (const button of document.querySelectorAll(`button[data-fav="${CSS.escape(id)}"]`)) {
        button.setAttribute('aria-pressed', String(state.favs.has(id)))
        button.setAttribute('aria-label', `${state.favs.has(id) ? '取消收藏' : '收藏'}`)
      }
      if (state.route === 'favorites' && state.refreshFeed) state.refreshFeed()
    }
  })

  document.addEventListener('input', (event) => {
    const target = event.target
    if (!(target instanceof HTMLInputElement)) return
    if (target.id === 'feed-search') {
      state.keyword = target.value
      if (state.refreshFeed) state.refreshFeed()
    } else if (target.id === 'models-search') {
      state.modelKeyword = target.value
      const body = document.getElementById('models-body')
      if (body) body.innerHTML = modelsBodyHtml()
    }
  })
}

/** 启动：并行读取三份数据文件，单份失败不阻塞其他视图；渲染默认路由。 */
async function main() {
  state.favs = loadFavs()
  const [news, models, reset] = await Promise.allSettled([
    fetch('./data/news.json', { cache: 'no-store' }).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }),
    fetch('./data/models.json', { cache: 'no-store' }).then((response) => (response.ok ? response.json() : null)),
    fetch('./data/reset.json', { cache: 'no-store' }).then((response) => (response.ok ? response.json() : null)),
  ])
  state.data = news.status === 'fulfilled' ? news.value : null
  state.models = models.status === 'fulfilled' ? models.value : null
  state.reset = reset.status === 'fulfilled' ? reset.value : null

  const repo = state.data?.site?.repoUrl
  if (repo) document.getElementById('side-repo').href = safeUrl(repo)
  if (state.data?.site?.description) {
    const meta = document.querySelector('meta[name="description"]')
    if (meta) meta.setAttribute('content', state.data.site.description)
  }

  bindEvents()
  render()
}

void main()
