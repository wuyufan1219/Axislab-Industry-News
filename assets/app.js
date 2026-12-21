/**
 * 管道行业观察 · 前端渲染。
 * 职责：读取 data/news.json，渲染首屏统计、当前热点排行、按日分组的信息流、分类筛选与关键词搜索。
 * 非职责：不发起第三方请求、不改写采集数据；所有来自 data 的文本都经 escapeHtml 转义后再插入页面。
 * 数据流：fetch(news.json) → state → renderStats / renderTopics / renderHot / renderFeed。
 */
const state = { data: null, category: '全部', keyword: '' }

const railTopics = document.getElementById('rail-topics')
const chipsEl = document.getElementById('chips')
const hotEl = document.getElementById('hot-list')
const hotCountEl = document.getElementById('hot-count')
const daysEl = document.getElementById('days')
const emptyEl = document.getElementById('empty')
const statsEl = document.getElementById('stats')
const feedCountEl = document.getElementById('feed-count')
const searchEl = document.getElementById('search')

/** 转义插入 HTML 的文本，避免信源标题中的特殊字符破坏页面结构。 */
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

/** 把 yyyy-MM-dd 显示为「12月21日 周一」；星期按 UTC 日期分量计算，避免浏览器时区造成跨日错位。 */
function dayLabel(publishedAt) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(publishedAt ?? '')
  if (!match) return publishedAt || '日期未知'
  const weekdayIndex = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay()
  return `${Number(match[2])}月${Number(match[3])}日 周${'日一二三四五六'[weekdayIndex]}`
}

/** 分类计数（按当前数据统计），供导航与筛选条共用。 */
function categoryCounts(items) {
  const counts = new Map()
  for (const item of items) counts.set(item.category, (counts.get(item.category) ?? 0) + 1)
  return counts
}

/** 渲染首屏三项真实统计：信息条数、分类数、最近更新日期。 */
function renderStats(data) {
  const items = data.items ?? []
  const latest = items.reduce((max, item) => (item.publishedAt > max ? item.publishedAt : max), '')
  const cards = [
    ['关键信息', items.length],
    ['覆盖分类', new Set(items.map((item) => item.category)).size],
    ['最近更新', latest || '—'],
  ]
  statsEl.innerHTML = cards
    .map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`)
    .join('')
}

/** 渲染桌面分类轨道与移动端分类筛选条，两者共用 data-category 事件委托。 */
function renderTopics(data) {
  const items = data.items ?? []
  const counts = categoryCounts(items)
  const names = ['全部', ...counts.keys()]
  const button = (name, count, extraClass, countClass) =>
    `<button type="button" class="${extraClass}" data-category="${escapeHtml(name)}" aria-pressed="${name === state.category}">` +
    `<span>${escapeHtml(name)}</span><span class="${countClass}">${count}</span></button>`
  railTopics.innerHTML = names
    .map((name) => `<li>${button(name, name === '全部' ? items.length : counts.get(name), 'rail-button', 'rail-count')}</li>`)
    .join('')
  chipsEl.innerHTML = names
    .map((name) => button(name, name === '全部' ? items.length : counts.get(name), 'chip', 'chip-count'))
    .join('')
}

/** 渲染当前热点：重要度最高的 5 条，展示排名、来源、分类与重要度条。 */
function renderHot(data) {
  const top = [...(data.items ?? [])].sort((a, b) => b.score - a.score || b.publishedAt.localeCompare(a.publishedAt)).slice(0, 5)
  hotCountEl.textContent = `${top.length} 条`
  hotEl.innerHTML = top
    .map(
      (item, index) =>
        '<li class="hot-item">' +
        `<span class="hot-rank" aria-hidden="true">${index + 1}</span>` +
        '<div class="hot-body">' +
        `<a class="hot-title" href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a>` +
        `<div class="hot-meta"><span>${escapeHtml(item.category)}</span><span>${escapeHtml(item.source)}</span><span>${escapeHtml(item.publishedAt)}</span></div>` +
        '</div>' +
        `<div class="hot-score" aria-label="重要度 ${escapeHtml(item.score)}">` +
        `<span class="meter" aria-hidden="true"><span style="width:${Math.max(0, Math.min(100, Number(item.score) || 0))}%"></span></span>` +
        `<span>重要度 ${escapeHtml(item.score)}</span>` +
        '</div>' +
        '</li>',
    )
    .join('')
}

/** 按分类与关键词过滤后的条目，按日期倒序、重要度倒序排列。 */
function filteredItems() {
  const items = state.data?.items ?? []
  const keyword = state.keyword.trim().toLowerCase()
  return items
    .filter((item) => {
      if (state.category !== '全部' && item.category !== state.category) return false
      if (!keyword) return true
      return `${item.title} ${item.summary} ${item.source} ${item.category}`.toLowerCase().includes(keyword)
    })
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.score - a.score)
}

/** 渲染按日分组的信息流；同一天的条目放在同一天标题下。 */
function renderFeed() {
  const items = filteredItems()
  feedCountEl.textContent = `${items.length} 条`
  emptyEl.hidden = items.length > 0

  const groups = new Map()
  for (const item of items) {
    if (!groups.has(item.publishedAt)) groups.set(item.publishedAt, [])
    groups.get(item.publishedAt).push(item)
  }

  daysEl.innerHTML = [...groups.entries()]
    .map(([day, rows]) => {
      const list = rows
        .map((item) => {
          const hot = item.score >= 80 ? '<span class="tag tag-hot">重点关注</span>' : ''
          const summary = item.summary ? `<p class="item-summary">${escapeHtml(item.summary)}</p>` : ''
          return (
            '<li><article class="item">' +
            `<div class="item-byline"><span class="item-source">${escapeHtml(item.source)}</span></div>` +
            `<h4 class="item-title"><a href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a></h4>` +
            summary +
            '<div class="item-foot">' +
            `<span class="tag">${escapeHtml(item.category)}</span>${hot}` +
            `<span class="item-score">重要度 ${escapeHtml(item.score)}</span>` +
            `<a class="item-origin" href="${safeUrl(item.url)}" target="_blank" rel="noopener">阅读原文</a>` +
            '</div>' +
            '</article></li>'
          )
        })
        .join('')
      return (
        `<section class="day" aria-label="${escapeHtml(dayLabel(day))}">` +
        `<div class="day-head"><h3><time datetime="${escapeHtml(day)}">${escapeHtml(dayLabel(day))}</time></h3><span>${rows.length} 条</span></div>` +
        `<ul class="day-list">${list}</ul>` +
        '</section>'
      )
    })
    .join('')
}

/** 更新分类按钮的选中态。 */
function syncTopicButtons() {
  for (const button of document.querySelectorAll('[data-category]')) {
    button.setAttribute('aria-pressed', String(button.dataset.category === state.category))
  }
}

/** 绑定分类切换与搜索交互（事件委托覆盖桌面轨道与移动端筛选条）。 */
function bindEvents() {
  document.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-category]')
    if (!button) return
    state.category = button.dataset.category
    syncTopicButtons()
    renderFeed()
  })
  searchEl.addEventListener('input', () => {
    state.keyword = searchEl.value
    renderFeed()
  })
}

/** 补全页面上的仓库与站点链接、页脚生成时间。 */
function renderChrome(data) {
  const site = data.site ?? {}
  const repo = site.repoUrl ? safeUrl(site.repoUrl) : './index.html'
  document.getElementById('topbar-repo').href = repo
  document.getElementById('footer-repo').href = repo
  if (site.siteUrl) document.getElementById('footer-site').href = safeUrl(site.siteUrl)
  if (site.description) {
    const meta = document.querySelector('meta[name="description"]')
    if (meta) meta.setAttribute('content', site.description)
  }
  const generated = data.generatedAt ? new Date(data.generatedAt).toLocaleString('zh-CN', { hour12: false }) : ''
  if (generated) {
    const note = document.getElementById('footer-note')
    note.textContent = `${note.textContent.trim()} 数据更新于 ${generated}。`
  }
}

/** 启动：读取数据并首次渲染；失败时给出可操作的空状态，不显示假数据。 */
async function main() {
  try {
    const response = await fetch('./data/news.json', { cache: 'no-store' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    state.data = await response.json()
    renderChrome(state.data)
    renderStats(state.data)
    renderTopics(state.data)
    renderHot(state.data)
    bindEvents()
    renderFeed()
  } catch (error) {
    daysEl.innerHTML = ''
    hotEl.innerHTML = ''
    emptyEl.hidden = false
    emptyEl.textContent = '数据加载失败，请稍后刷新重试。'
    console.error(error)
  }
}

void main()
