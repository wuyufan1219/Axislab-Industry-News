/**
 * 管道行业观察 · 前端单页应用。
 * 职责：读取 data/news.json、data/models.json、data/reset.json，渲染侧栏六个视图：
 *      精选 / 全部动态 / 热点榜 / 行业日报 / 模型榜 / 重置监控；
 *      支持领域筛选（油气、CAD、GIS、AI 等）与关键词搜索。
 * 非职责：不在前端抓取第三方站点；数据由 scripts/collect.mjs 与 scripts/collect-aihot.mjs 生成。
 * 路由：hash 路由（#/all、#/all/oilgas、#/selected、#/hot、#/daily、#/models、#/reset）。
 * 视图：精选在信息流上方展示当前热点；热点榜按重要度排出前三焦点卡与后续列表；
 *      行业日报按日/周/月汇编；模型榜按五个榜单切换并支持搜索与开源/国产筛选；重置监控展示状态、统计与日历。
 */
const state = {
  data: null,
  models: null,
  reset: null,
  route: 'all',
  tab: 'all',
  keyword: '',
  modelKeyword: '',
  modelBoard: 'general',
  modelOpenSource: false,
  modelDomestic: false,
  dailyPeriod: 'day',
  dailyKey: '',
}

/** 精选门槛：与采集脚本的 0–100 重要度对齐，达到该分数的条目进入「精选」。 */
const SELECTED_FLOOR = 75
/** 热点榜最多展示条数。 */
const HOT_LIMIT = 20
/** 行业日报各周期汇总最多展示的看点条数（不含头条）。 */
const DAILY_POINTS = 8
/** 厂商名到本地 Logo 文件名的映射；未收录的厂商回退为厂商首字徽章。 */
const VENDOR_LOGOS = {
  OpenAI: 'openai.svg',
  Anthropic: 'anthropic.svg',
  Google: 'google.svg',
  Meta: 'meta.svg',
  Alibaba: 'qianwen.svg',
  DeepSeek: 'deepseek.svg',
  'Z.ai': 'z-ai.svg',
  'Moonshot AI': 'moonshot.svg',
  xAI: 'xai.svg',
  Tencent: 'tencent.svg',
  StepFun: 'stepfun.svg',
  'Mistral AI': 'mistral.svg',
  Xiaomi: 'xiaomi-mimo.svg',
  MiniMax: 'minimax.svg',
  Baidu: 'ernie.svg',
  Amazon: 'amazon.svg',
  InclusionAI: 'inclusionai.png',
  'Thinking Machines Lab': 'thinkingmachines.png',
}

/** 信源名称到站点图标的映射（按关键字匹配，覆盖同名分栏）；未命中时回退为来源首字。 */
const SOURCE_ICONS = [
  { match: '国家管网', file: 'pipechina.png' },
  { match: '国际燃气网', file: 'gas-in-en.png' },
  { match: '超图软件', file: 'supermap.png' },
  { match: '中望软件', file: 'zwsoft.png' },
  { match: '浩辰CAD', file: 'gstarcad.png' },
  { match: '泰伯网', file: '3snews.png' },
  { match: '量子位', file: 'qbitai.png' },
  { match: 'InfoQ', file: 'infoq.png' },
]

/** 按信源名称找本地图标路径；没有映射时返回空串，由调用方回退文字首字。 */
function sourceIcon(source) {
  const hit = SOURCE_ICONS.find((entry) => String(source ?? '').includes(entry.match))
  return hit ? `./assets/sources/${hit.file}` : ''
}

/** 模型榜国产厂商判断用名单（按厂商名匹配）。 */
const DOMESTIC_VENDORS = new Set([
  'DeepSeek',
  'Alibaba',
  'Moonshot AI',
  'MiniMax',
  'Zhipu',
  'ByteDance',
  'Tencent',
  'Baidu',
  '01.AI',
  'iFlytek',
  'Xiaomi',
])

/** 侧栏导航分组：内容（精选/全部动态/热点榜/行业日报）与模型（模型榜/重置监控）。 */
const NAV_GROUPS = [
  {
    label: '内容',
    items: [
      { id: 'selected', label: '精选', icon: 'star' },
      { id: 'all', label: '全部动态', icon: 'list' },
      { id: 'hot', label: '热点榜', icon: 'flame' },
      { id: 'daily', label: '行业日报', icon: 'calendar' },
    ],
  },
  {
    label: '模型',
    items: [
      { id: 'models', label: '模型榜', icon: 'chart' },
      { id: 'reset', label: '重置监控', icon: 'refresh' },
    ],
  },
]
const NAV = NAV_GROUPS.flatMap((group) => group.items)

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

/** 侧栏图标：统一 16px 线性 SVG。 */
const ICONS = {
  star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1.1 5.9L12 16.9 6.7 19.7l1.1-5.9L3.5 9.7l5.9-.8z"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  flame: '<path d="M12 3c1.5 3.5 4.5 5.2 4.5 9a4.5 4.5 0 01-9 0c0-1.8.8-3.2 1.8-4.4.4 1.2 1 1.9 1.9 2.4C11 8 11 5.5 12 3z"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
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

/** 星期中文名。 */
function weekdayName(publishedAt) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(publishedAt ?? '')
  if (!match) return ''
  const index = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay()
  return `星期${'日一二三四五六'[index]}`
}

/** 把 yyyy-MM-dd 显示为「12月21日 星期一」。 */
function dayLabel(publishedAt) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(publishedAt ?? '')
  if (!match) return publishedAt || '日期未知'
  return `${Number(match[2])}月${Number(match[3])}日 ${weekdayName(publishedAt)}`
}

/** 简短日期「12月21日」。 */
function shortDay(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '')
  return match ? `${Number(match[2])}月${Number(match[3])}日` : date || ''
}

/** 本地生成时间显示。 */
function timeText(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('zh-CN', { hour12: false })
}

/** 侧栏图标 HTML。 */
function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ''}</svg>`
}

/** 由 domains 推导组合标签（AI + CAD、AI + GIS、AI + 油气），没有组合时返回空串。 */
function comboLabel(item) {
  const domains = item.domains ?? []
  if (domains.includes('ai') && domains.includes('cad')) return 'AI + CAD'
  if (domains.includes('ai') && domains.includes('gis')) return 'AI + GIS'
  if (domains.includes('ai') && domains.includes('oilgas')) return 'AI + 油气'
  return ''
}

/**
 * 判断条目是否命中某个领域标签。
 * 油气/CAD/GIS/AI 四个主题标签允许按 domains 交叉命中（让 AI + GIS 等组合同时出现在两个标签下）；
 * 科技/政策/安全 只按主分类匹配，避免正文里出现“规范”“安全”等词就被拉进对应标签。
 */
function matchesTab(item, tabKey) {
  if (tabKey === 'all') return true
  if (tabKey === 'tech' || tabKey === 'policy' || tabKey === 'safety') return item.categoryKey === tabKey
  return item.categoryKey === tabKey || (item.domains ?? []).includes(tabKey)
}

/** 解析 hash 路由：#/all、#/all/<tab>、#/selected、#/hot、#/daily、#/models、#/reset。 */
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

/** 单条时间线条目的 HTML：左侧时刻与圆点，右侧内容卡片；来源前加首字徽章，重要度做成描边小徽标。 */
function entryHtml(item) {
  const combo = comboLabel(item)
  const picked = item.score >= SELECTED_FLOOR ? '<span class="tag tag-picked">精选</span>' : ''
  const comboTag = combo ? `<span class="tag tag-combo">${escapeHtml(combo)}</span>` : ''
  const summary = item.summary ? `<p class="entry-summary">${escapeHtml(item.summary)}</p>` : ''
  const iconUrl = sourceIcon(item.source)
  const avatar = iconUrl
    ? `<span class="source-avatar has-logo" aria-hidden="true"><img src="${iconUrl}" alt="" width="16" height="16" /></span>`
    : `<span class="source-avatar" aria-hidden="true">${escapeHtml((item.source || '来').trim().slice(0, 1))}</span>`
  const scoreHigh = item.score >= 80 ? ' high' : ''
  return (
    '<li><article class="entry">' +
    `<div class="entry-rail"><time class="entry-time" datetime="${escapeHtml(item.publishedAt)}">${escapeHtml(item.time || '')}</time></div>` +
    '<span class="entry-marker" aria-hidden="true"></span>' +
    '<div class="entry-card">' +
    '<div class="entry-top">' +
    `${avatar}<span class="entry-source">${escapeHtml(item.source)}</span>${picked}` +
    `<span class="entry-score${scoreHigh}"><span>重要度</span><b>${escapeHtml(item.score)}</b></span>` +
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

/** 渲染侧栏导航（含分组小标题）与当前激活项。 */
function renderNav(active) {
  const nav = document.getElementById('side-nav')
  nav.innerHTML = NAV_GROUPS.map(
    (group) =>
      `<div class="nav-group-label">${escapeHtml(group.label)}</div>` +
      group.items
        .map((entry) => {
          const current = entry.id === active
          return (
            `<a class="nav-item${current ? ' active' : ''}" href="#/${entry.id}"${current ? ' aria-current="page"' : ''}>` +
            `${icon(entry.icon)}<span>${escapeHtml(entry.label)}</span></a>`
          )
        })
        .join(''),
  ).join('')
}

/** 精选 / 全部动态视图共用的头部（标题 + 领域标签 + 搜索框）。 */
function feedHeaderHtml(title) {
  return (
    '<div class="page-head">' +
    `<h1 class="page-title">${escapeHtml(title)}</h1>` +
    '<div class="head-tools">' +
    `<div class="tabs" role="tablist" aria-label="按领域筛选">${tabsHtml(state.tab)}</div>` +
    '<label class="search-box"><span class="sr-only">搜索标题、摘要或来源</span>' +
    `<input id="feed-search" type="search" placeholder="搜索标题、摘要或来源" value="${escapeHtml(state.keyword)}" autocomplete="off"></label>` +
    '</div></div>'
  )
}

/** 当前热点面板（仅精选页）：按重要度取前 5 条，右上角进入完整榜单。 */
function hotPanelHtml() {
  const top = [...(state.data?.items ?? [])]
    .sort((a, b) => b.score - a.score || b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, 5)
  if (!top.length) return ''
  const rows = top
    .map(
      (item, index) =>
        '<li class="hot-row">' +
        `<span class="hot-rank" aria-hidden="true">${index + 1}</span>` +
        `<a class="hot-row-title" href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a>` +
        `<span class="hot-row-meta"><span>${escapeHtml(item.category)}</span><span>${escapeHtml(item.source)}</span></span>` +
        `<span class="hot-row-score">重要度 ${escapeHtml(item.score)}</span>` +
        '</li>',
    )
    .join('')
  return (
    '<section class="hot-panel" aria-labelledby="hot-panel-title">' +
    `<div class="hot-panel-head"><h2 id="hot-panel-title">当前热点</h2><a href="#/hot">完整榜单</a></div>` +
    `<ol class="hot-rows">${rows}</ol>` +
    '</section>'
  )
}

/** 「精选」「全部动态」视图；返回后只重绘列表区域，避免搜索输入框失焦。 */
function renderFeedView(root, mode) {
  const all = state.data?.items ?? []
  let title = '全部行业动态'
  if (mode === 'selected') title = '精选'
  else if (mode === 'all' && state.tab !== 'all') {
    title = `${TABS.find((tab) => tab.key === state.tab)?.label ?? ''}动态`.trim()
  }

  /** 每次都从最新状态（标签、搜索词）取条目。 */
  const computeItems = () => {
    const base = mode === 'selected' ? all.filter((item) => item.score >= SELECTED_FLOOR) : all
    return sortFeed(byKeyword(base.filter((item) => matchesTab(item, state.tab)), state.keyword))
  }

  root.innerHTML =
    feedHeaderHtml(title) +
    (mode === 'selected' ? hotPanelHtml() : '') +
    `<div id="feed-body">${timelineHtml(computeItems())}</div>`

  state.refreshFeed = () => {
    const body = document.getElementById('feed-body')
    if (body) body.innerHTML = timelineHtml(computeItems())
  }
}

/** 热点榜：前三名焦点卡 + 其余排行列表，按重要度排序取前 20 条。 */
function renderHotView(root) {
  const top = [...(state.data?.items ?? [])]
    .sort((a, b) => b.score - a.score || b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, HOT_LIMIT)
  const generated = timeText(state.data?.generatedAt)
  if (!top.length) {
    root.innerHTML =
      '<div class="page-head"><h1 class="page-title">行业热点榜</h1></div><p class="empty">暂时没有可排序的信息。</p>'
    return
  }

  /** 单张焦点卡（前三名）的 HTML。 */
  const featureCard = (item, index) => {
    const summary = item.summary ? `<p class="hot-card-summary">${escapeHtml(item.summary)}</p>` : ''
    return (
      `<article class="hot-card${index === 0 ? ' hot-card-lead' : ''}">` +
      `<div class="hot-card-top"><span class="hot-card-rank">NO.${String(index + 1).padStart(2, '0')}</span>` +
      (item.score >= SELECTED_FLOOR ? '<span class="tag tag-picked">精选</span>' : '') +
      '<span class="hot-card-score">重要度 ' + escapeHtml(item.score) + '</span></div>' +
      `<h2 class="hot-card-title"><a href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a></h2>` +
      summary +
      `<p class="hot-card-meta"><span>${escapeHtml(item.category)}</span><span>${escapeHtml(item.source)}</span><span>${escapeHtml(item.publishedAt)}</span></p>` +
      '</article>'
    )
  }

  const more = top
    .slice(3)
    .map(
      (item, index) =>
        '<li class="hot-more-row">' +
        `<span class="hot-more-rank" aria-hidden="true">${String(index + 4).padStart(2, '0')}</span>` +
        `<div class="hot-more-body"><h3><a href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a></h3>` +
        `<p class="hot-more-meta"><span>${escapeHtml(item.category)}</span><span>${escapeHtml(item.source)}</span><span>${escapeHtml(item.publishedAt)}</span></p></div>` +
        `<span class="hot-more-score">${escapeHtml(item.score)}</span>` +
        '</li>',
    )
    .join('')

  root.innerHTML =
    '<div class="page-head hot-page-head"><div><h1 class="page-title">行业热点榜</h1>' +
    `<p class="page-sub">按重要度分数从高到低排列${generated ? `，数据更新于 ${escapeHtml(generated)}` : ''}</p></div>` +
    '<span class="head-note">共 ' +
    top.length +
    ' 条</span></div>' +
    '<div class="hot-grid">' +
    featureCard(top[0], 0) +
    (top[1] ? featureCard(top[1], 1) : '') +
    (top[2] ? featureCard(top[2], 2) : '') +
    '</div>' +
    (more
      ? `<div class="section-line"><h2>继续看 No.04-${String(top.length).padStart(2, '0')}</h2></div><ol class="hot-more">${more}</ol>`
      : '')
}

/** 计算某一日期所在周的周一（yyyy-MM-dd）。 */
function weekStart(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr ?? '')
  if (!match) return dateStr
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  const day = date.getUTCDay()
  const offset = day === 0 ? -6 : 1 - day
  date.setUTCDate(date.getUTCDate() + offset)
  return date.toISOString().slice(0, 10)
}

/** 周起始日加 6 天的日期字符串。 */
function weekEnd(start) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(start ?? '')
  if (!match) return start
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  date.setUTCDate(date.getUTCDate() + 6)
  return date.toISOString().slice(0, 10)
}

/** 按日报/周报/月报口径把条目归入周期，周期按时间倒序返回。 */
function buildPeriods(items, period) {
  const groups = new Map()
  for (const item of items) {
    let key = item.publishedAt
    if (period === 'week') key = weekStart(item.publishedAt)
    else if (period === 'month') key = item.publishedAt.slice(0, 7)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(item)
  }
  return [...groups.entries()]
    .map(([key, rows]) => {
      const sorted = [...rows].sort((a, b) => b.score - a.score || b.publishedAt.localeCompare(a.publishedAt))
      let label = dayLabel(key)
      let short = { main: key.slice(8, 10), sub: weekdayName(key).replace('星期', '周') }
      if (period === 'week') {
        const end = weekEnd(key)
        label = `${shortDay(key)} — ${shortDay(end)}`
        short = { main: `${shortDay(key).replace('月', '/').replace('日', '')}`, sub: '周' }
      } else if (period === 'month') {
        const [year, month] = key.split('-')
        label = `${year}年${Number(month)}月`
        short = { main: `${Number(month)}月`, sub: year }
      }
      return { key, label, short, items: sorted, headline: sorted[0]?.title ?? '' }
    })
    .sort((a, b) => b.key.localeCompare(a.key))
}

/** 行业日报视图：左侧周期列表 + 右侧报告版面（日报 / 周报 / 月报）。 */
function renderDailyView(root) {
  const all = sortFeed(state.data?.items ?? [])
  const period = state.dailyPeriod
  const periods = buildPeriods(all, period)
  if (!periods.length) {
    root.innerHTML =
      '<div class="page-head"><h1 class="page-title">行业日报</h1></div><p class="empty">暂无信息。</p>'
    return
  }
  // 默认选中最近一个信息量足够的周期（至少 3 条），避免落在只有一条的日期上让版面显得空。
  if (!periods.some((entry) => entry.key === state.dailyKey)) {
    state.dailyKey = (periods.find((entry) => entry.items.length >= 3) ?? periods[0]).key
  }
  const current = periods.find((entry) => entry.key === state.dailyKey) ?? periods[0]
  const periodWord = period === 'day' ? '行业日报' : period === 'week' ? '行业周报' : '行业月报'
  const items = current.items
  const sources = new Set(items.map((item) => item.source)).size
  const picked = items.filter((item) => item.score >= SELECTED_FLOOR).length
  const chars = items.reduce((sum, item) => sum + (item.summary?.length ?? 0) + item.title.length, 0)
  const minutes = Math.max(1, Math.round(chars / 400))
  const lead = items[0]
  const points = items.slice(1, 1 + DAILY_POINTS)

  const tabs = [
    { key: 'day', label: '日报' },
    { key: 'week', label: '周报' },
    { key: 'month', label: '月报' },
  ]
    .map(
      (tab) =>
        `<button type="button" class="tab${tab.key === period ? ' active' : ''}" data-daily-period="${tab.key}" aria-selected="${tab.key === period}">${tab.label}</button>`,
    )
    .join('')

  const periodList = periods
    .slice(0, 16)
    .map(
      (entry) =>
        `<button type="button" class="period-item${entry.key === current.key ? ' active' : ''}" data-daily-key="${escapeHtml(entry.key)}">` +
        `<span class="period-date"><b>${escapeHtml(entry.short.main)}</b><small>${escapeHtml(entry.short.sub)}</small></span>` +
        `<span class="period-headline">${escapeHtml(entry.headline)}</span></button>`,
    )
    .join('')

  const pointItems = points
    .map(
      (item, index) =>
        '<li class="point-item">' +
        `<span class="point-rank" aria-hidden="true">${index + 1}</span>` +
        `<div class="point-body"><h4><a href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a></h4>` +
        `<p class="point-meta"><span>${escapeHtml(item.source)}</span><span>重要度 ${escapeHtml(item.score)}</span></p></div>` +
        '</li>',
    )
    .join('')

  root.innerHTML =
    '<div class="daily-layout">' +
    '<aside class="daily-side" aria-label="往期列表">' +
    `<div class="tabs daily-tabs" role="tablist">${tabs}</div>` +
    '<div class="daily-side-title">往期</div>' +
    `<div class="period-list">${periodList}</div>` +
    '</aside>' +
    '<article class="daily-sheet">' +
    '<header class="sheet-head">' +
    `<div class="sheet-topline"><span>${escapeHtml(current.label)}</span><span>行业情报 每日要闻</span><span>按${period === 'day' ? '日' : period === 'week' ? '周' : '月'}汇编</span></div>` +
    `<div class="sheet-masthead"><h1>${escapeHtml(periodWord)}</h1><p>轴枢 Axislab 行业情报</p></div>` +
    `<p class="sheet-range">收录范围：${escapeHtml(current.label)}</p>` +
    '</header>' +
    '<dl class="sheet-stats">' +
    `<div><dt>件大事</dt><dd>${items.length}</dd></div>` +
    `<div><dt>个来源</dt><dd>${sources}</dd></div>` +
    `<div><dt>条精选</dt><dd>${picked}</dd></div>` +
    `<div><dt>分钟读完</dt><dd>${minutes}</dd></div>` +
    '</dl>' +
    '<div class="sheet-body">' +
    '<section class="sheet-lead"><h3>头条</h3>' +
    `<article class="lead-card"><h4><a href="${safeUrl(lead.url)}" target="_blank" rel="noopener">${escapeHtml(lead.title)}</a></h4>` +
    (lead.summary ? `<p>${escapeHtml(lead.summary)}</p>` : '') +
    `<p class="lead-meta"><span>${escapeHtml(lead.category)}</span><span>${escapeHtml(lead.source)}</span><span>重要度 ${escapeHtml(lead.score)}</span></p></article>` +
    '</section>' +
    '<section class="sheet-points"><h3>今日看点</h3>' +
    (pointItems ? `<ol class="point-list">${pointItems}</ol>` : '<p class="empty">本期暂无更多看点。</p>') +
    '</section>' +
    '</div>' +
    '</article>' +
    '</div>'
}

/** 模型榜表格与筛选状态的 HTML；随搜索框与筛选按钮输入局部刷新。 */
function modelsBodyHtml() {
  const models = state.models
  if (!models) return '<p class="empty">模型榜数据暂未生成，请稍后刷新重试。</p>'
  const boards = models.boards ?? []
  const board = boards.find((entry) => entry.key === state.modelBoard) ?? boards[0]
  if (!board) return '<p class="empty">模型榜数据暂未生成，请稍后刷新重试。</p>'
  const keyword = state.modelKeyword.trim().toLowerCase()
  const rows = (board.items ?? []).filter((item) => {
    if (state.modelOpenSource && !item.openSource) return false
    if (state.modelDomestic && !DOMESTIC_VENDORS.has(item.vendor)) return false
    if (!keyword) return true
    return `${item.name} ${item.vendor}`.toLowerCase().includes(keyword)
  })
  /** 厂商 Logo 徽标：命中映射时显示本地 SVG，否则回退为厂商首字。 */
  const logoBadge = (vendor) => {
    const slug = VENDOR_LOGOS[vendor]
    if (slug) {
      return `<span class="model-badge" aria-hidden="true"><img src="./assets/logos/${slug}" alt="" width="20" height="20" /></span>`
    }
    return `<span class="model-badge" aria-hidden="true">${escapeHtml((vendor || '?').trim().slice(0, 1))}</span>`
  }
  const body = rows
    .map(
      (item) =>
        '<tr>' +
        `<td class="num">${String(item.rank).padStart(2, '0')}</td>` +
        `<td class="model-cell"><div class="model-head">${logoBadge(item.vendor)}` +
        `<span class="model-name"><a href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.name)}</a>` +
        `<small>${escapeHtml(item.vendor)}${item.openSource ? ' · 开源权重' : ''}</small></span></div></td>` +
        `<td class="num">${escapeHtml(item.releaseDate || '—')}</td>` +
        `<td class="coverage-cell"><span>${escapeHtml(item.evalCount || '—')}</span><small>${escapeHtml(item.coverage)}</small></td>` +
        `<td class="num">${escapeHtml(item.cachePrice || '—')}</td>` +
        `<td class="num">${escapeHtml(item.inputPrice || '—')}</td>` +
        `<td class="num">${escapeHtml(item.outputPrice || '—')}</td>` +
        `<td class="num score-cell">${item.score === null ? '—' : escapeHtml(item.score.toFixed(1))}</td>` +
        '</tr>',
    )
    .join('')
  const table = rows.length
    ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">AIHOT 模型榜（' +
      escapeHtml(board.label) +
      '）</caption>' +
      '<thead><tr><th scope="col">名次</th><th scope="col">模型</th><th scope="col">上线日期</th><th scope="col">评测覆盖</th><th scope="col">缓存命中</th><th scope="col">输入价格</th><th scope="col">输出价格</th><th scope="col">AIHOT 评分</th></tr></thead>' +
      `<tbody>${body}</tbody></table></div>`
    : '<p class="empty">没有匹配的模型。</p>'

  const unrankedRows = (models.unranked ?? [])
    .map(
      (item) =>
        '<li>' +
        `<a href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.name)}</a>` +
        `<span>${escapeHtml(item.vendor)}</span><span>评分 ${escapeHtml(item.score === null ? '—' : item.score.toFixed(1))}</span><span>${escapeHtml(item.reason)}</span>` +
        '</li>',
    )
    .join('')
  const unranked =
    state.modelBoard === 'general' && unrankedRows
      ? `<section class="unranked"><h2>有成绩、暂不排名</h2><ul class="unranked-list">${unrankedRows}</ul></section>`
      : ''
  return table + unranked
}

/** 模型榜视图：五个榜单切换、搜索、开源/国产筛选与价格列。 */
function renderModelsView(root) {
  const models = state.models
  const boards = models?.boards ?? []
  const board = boards.find((entry) => entry.key === state.modelBoard) ?? boards[0]
  const updated = models?.updatedAt ? `，更新于 ${escapeHtml(models.updatedAt)}（北京时间）` : ''
  const evaluation = models?.evaluation ? `，${escapeHtml(models.evaluation)}` : ''
  const tabs = boards
    .map(
      (entry) =>
        `<button type="button" class="tab${entry.key === (board?.key ?? 'general') ? ' active' : ''}" data-model-board="${escapeHtml(entry.key)}" aria-selected="${entry.key === (board?.key ?? 'general')}">${escapeHtml(entry.label)}</button>`,
    )
    .join('')
  const summary = board?.summary
    ? `<p class="source-note">${escapeHtml(board.summary)} 数据来自 <a href="${safeUrl(board.url)}" target="_blank" rel="noopener">AIHOT 模型榜</a>${updated}${evaluation}。</p>`
    : `<p class="source-note">数据来自 <a href="${safeUrl(models?.source?.url ?? 'https://aihot.news/leaderboard')}" target="_blank" rel="noopener">AIHOT 模型榜</a>${updated}${evaluation}。</p>`

  root.innerHTML =
    '<div class="page-head head-with-actions"><h1 class="page-title">大模型排行榜</h1>' +
    '<div class="head-links"><a href="https://aihot.news/leaderboard/sources" target="_blank" rel="noopener">评测来源</a>' +
    '<a href="https://aihot.news/leaderboard/rules" target="_blank" rel="noopener">排序怎么算</a></div></div>' +
    `<div class="tabs board-tabs" role="tablist" aria-label="榜单分类">${tabs}</div>` +
    summary +
    '<div class="model-controls">' +
    `<span class="board-count">${escapeHtml(board?.label ?? '综合')}榜 ${board?.items?.length ?? 0} 个模型</span>` +
    '<label class="search-box"><span class="sr-only">搜索模型</span>' +
    `<input id="models-search" type="search" placeholder="搜索模型" value="${escapeHtml(state.modelKeyword)}" autocomplete="off"></label>` +
    `<button type="button" class="filter-btn" data-model-filter="openSource" aria-pressed="${state.modelOpenSource}">开源模型</button>` +
    `<button type="button" class="filter-btn" data-model-filter="domestic" aria-pressed="${state.modelDomestic}">国产模型</button>` +
    '</div>' +
    `<div id="models-body">${modelsBodyHtml()}</div>`
}

/** 取北京时间（Asia/Shanghai）的日期字符串 yyyy-MM-dd，供日历标记“今天”。 */
function todayInShanghai() {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

/** 生成重置日历 HTML：以最近有记录的月份为基准，标出有重置/发卡记录的日期并链接到 AIHOT 历史页；今天加高亮圈。 */
function calendarHtml(reset) {
  const dates = reset.calendarDates ?? []
  if (!dates.length) return '<p class="empty">暂无日历数据。</p>'
  const latest = dates[0]
  const [year, month] = latest.split('-').map(Number)
  const marked = new Set(dates)
  const today = todayInShanghai()
  const todayMonth = today.slice(0, 7)
  const thisMonth = `${year}-${String(month).padStart(2, '0')}`
  const first = new Date(Date.UTC(year, month - 1, 1))
  const total = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const offset = (first.getUTCDay() + 6) % 7
  const cells = []
  for (let i = 0; i < offset; i += 1) cells.push('<span class="cal-day cal-empty" aria-hidden="true"></span>')
  for (let day = 1; day <= total; day += 1) {
    const iso = `${thisMonth}-${String(day).padStart(2, '0')}`
    const isToday = iso === today
    const todayClass = isToday ? ' cal-today' : ''
    if (marked.has(iso)) {
      cells.push(
        `<a class="cal-day cal-marked${todayClass}" href="https://aihot.news/codex-reset/history/${iso}" target="_blank" rel="noopener" aria-label="${iso}${isToday ? ' 今天' : ''} 有重置记录"${isToday ? ' aria-current="date"' : ''}>${day}</a>`,
      )
    } else {
      cells.push(
        `<span class="cal-day${todayClass}"${isToday ? ` aria-label="${iso} 今天" aria-current="date"` : ''}>${day}</span>`,
      )
    }
  }
  const weekdays = ['一', '二', '三', '四', '五', '六', '日']
    .map((name) => `<span class="cal-weekday">${name}</span>`)
    .join('')
  const monthCount = dates.filter((date) => date.startsWith(thisMonth)).length
  const todayNote = todayMonth === thisMonth ? `<span>今天 ${Number(today.slice(5, 7))}月${Number(today.slice(8, 10))}日</span>` : ''
  return (
    `<div class="calendar"><div class="calendar-head"><h3>${year} 年 ${month} 月</h3><span class="calendar-meta"><span>本月有记录 ${monthCount} 天</span>${todayNote}</span></div>` +
    `<div class="cal-grid">${weekdays}${cells.join('')}</div></div>`
  )
}

/** 重置监控视图：上一轮重置状态、最近原帖、四项统计、重置日历与最近记录。 */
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
  const records = reset.records ?? []
  const latest = records[0]
  const pendingText = (reset.pending ?? []).join(' ') || '暂无新的待生效预告。'
  const scope = latest?.details?.find((detail) => detail.label === '适用范围')?.value ?? '未说明适用范围'
  const headline = stats.lastReset ? `上一次额度重置：${stats.lastReset}确认` : '暂无额度重置记录'

  const detailLine = (detail) => {
    const link = detail.link ? ` <a href="${safeUrl(detail.link)}" target="_blank" rel="noopener">查看原帖</a>` : ''
    const label = detail.label ? `<span class="detail-label">${escapeHtml(detail.label)}</span>` : ''
    return `<li>${label}${escapeHtml(detail.value)}${link}</li>`
  }
  const tweet = latest
    ? '<aside class="reset-tweet">' +
      `<div class="record-head"><span class="tag">${escapeHtml(latest.kind)}</span><h3>${escapeHtml(latest.title)}</h3></div>` +
      `<ul class="record-details">${(latest.details ?? []).map(detailLine).join('')}</ul>` +
      '</aside>'
    : ''

  const recordCards = records
    .map(
      (record) =>
        '<article class="record">' +
        `<div class="record-head"><span class="tag">${escapeHtml(record.kind)}</span><h3>${escapeHtml(record.title)}</h3></div>` +
        `<ul class="record-details">${(record.details ?? []).map(detailLine).join('')}</ul>` +
        '</article>',
    )
    .join('')
  const checked = reset.checkedAt ? `，最近一次完整核对：北京时间 ${escapeHtml(reset.checkedAt)}` : ''
  const notice = reset.notice ? ` ${escapeHtml(reset.notice)}` : ''

  root.innerHTML =
    '<div class="page-head reset-page-head"><div><h1 class="page-title">重置监控</h1>' +
    `<p class="page-sub">监控 Codex 额度重置与重置卡发放的公告和到账核实，全部为北京时间${checked}。${notice}</p></div>` +
    '<span class="head-note">全部为北京时间</span></div>' +
    '<div class="product-tabs" role="tablist" aria-label="监控产品"><span class="product-tab active" role="tab" aria-selected="true">Codex</span></div>' +
    '<section class="reset-hero">' +
    '<div class="reset-main">' +
    `<p class="reset-pending">${escapeHtml(pendingText)}</p>` +
    `<h2 class="reset-headline">${escapeHtml(headline)}</h2>` +
    `<p class="reset-scope">适用范围：${escapeHtml(scope)}</p>` +
    '<p class="reset-note">确认帖时间不代表精确到账时间。不预测尚未宣布的下一次重置。</p>' +
    '</div>' +
    tweet +
    '</section>' +
    (statRows ? `<dl class="stat-grid">${statRows}</dl>` : '') +
    '<p class="stat-note">推算记录也计入统计。数据来自 <a href="' +
    safeUrl(source.url) +
    '" target="_blank" rel="noopener">' +
    escapeHtml(source.name) +
    '</a>。</p>' +
    `<section class="calendar-section"><div class="section-line"><h2>重置日历</h2><p>点日期查看当天的重置、发卡和原帖</p></div>${calendarHtml(reset)}</section>` +
    `<section class="reset-section"><h2>最近记录</h2>${recordCards || '<p class="empty">最近没有记录。</p>'}</section>`
}

/** 根据当前 hash 路由渲染视图；切换路由时重置该视图的搜索词。 */
function render() {
  const route = parseRoute()
  const changed = state.route !== route.name
  if (changed) {
    state.keyword = ''
    state.modelKeyword = ''
    // 切换到新视图时把领域标签重置为“全部”，避免从“全部动态/CAD”跳到“精选”后仍被旧标签过滤成空列表。
    state.tab = route.name === 'all' && TABS.some((tab) => tab.key === route.sub) ? route.sub : 'all'
  }
  if (route.name === 'all') state.tab = TABS.some((tab) => tab.key === route.sub) ? route.sub : 'all'
  state.route = route.name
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
  else if (route.name === 'models') renderModelsView(root)
  else if (route.name === 'reset') renderResetView(root)
  else renderFeedView(root, 'all')
}

/** 仅刷新模型榜表格区域（保留搜索框焦点）。 */
function refreshModelsBody() {
  if (state.route !== 'models') return
  const body = document.getElementById('models-body')
  if (body) body.innerHTML = modelsBodyHtml()
}

/** 绑定全局事件：路由变化、标签切换、搜索输入、日报周期与模型筛选。 */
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
    const periodButton = event.target.closest('button[data-daily-period]')
    if (periodButton) {
      state.dailyPeriod = periodButton.dataset.dailyPeriod
      state.dailyKey = ''
      renderDailyView(document.getElementById('view-root'))
      return
    }
    const keyButton = event.target.closest('button[data-daily-key]')
    if (keyButton) {
      state.dailyKey = keyButton.dataset.dailyKey
      renderDailyView(document.getElementById('view-root'))
      return
    }
    const boardButton = event.target.closest('button[data-model-board]')
    if (boardButton) {
      state.modelBoard = boardButton.dataset.modelBoard
      renderModelsView(document.getElementById('view-root'))
      return
    }
    const filterButton = event.target.closest('button[data-model-filter]')
    if (filterButton) {
      const key = filterButton.dataset.modelFilter
      if (key === 'openSource') state.modelOpenSource = !state.modelOpenSource
      if (key === 'domestic') state.modelDomestic = !state.modelDomestic
      filterButton.setAttribute('aria-pressed', String(Boolean(state[key === 'openSource' ? 'modelOpenSource' : 'modelDomestic'])))
      refreshModelsBody()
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
      refreshModelsBody()
    }
  })
}

/** 启动：并行读取三份数据文件，单份失败不阻塞其他视图；渲染默认路由。 */
async function main() {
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
