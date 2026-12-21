/**
 * 管道行业观察 · 前端渲染。
 * 职责：读取 data/news.json，按分类与关键词筛选，渲染关键信息列表与原文链接。
 * 非职责：不发起第三方请求、不改写数据；所有来自 data 的文本都经 escapeHtml 转义后再插入页面。
 */
const state = { data: null, category: '全部', keyword: '' }

const listEl = document.getElementById('list')
const emptyEl = document.getElementById('empty')
const chipsEl = document.getElementById('chips')
const statsEl = document.getElementById('stats')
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

/** 分类计数（按当前数据统计），用于筛选条上的数字。 */
function categoryCounts(items) {
  const counts = new Map()
  for (const item of items) counts.set(item.category, (counts.get(item.category) ?? 0) + 1)
  return counts
}

/** 渲染顶部概览：信息条数、分类数、最近更新日期。 */
function renderHeader(data) {
  const items = data.items ?? []
  const latest = items.reduce((max, item) => (item.publishedAt > max ? item.publishedAt : max), '')
  const cards = [
    ['关键信息', items.length],
    ['分类', new Set(items.map((item) => item.category)).size],
    ['最近更新', latest || '—'],
  ]
  statsEl.innerHTML = cards
    .map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`)
    .join('')
  const site = data.site ?? {}
  if (site.description) document.getElementById('intro').textContent = site.description
  if (site.repoUrl) {
    const repo = safeUrl(site.repoUrl)
    document.getElementById('repo-link').href = repo
    const footerRepo = document.getElementById('footer-repo')
    footerRepo.href = repo
  }
  const generated = data.generatedAt ? new Date(data.generatedAt).toLocaleString('zh-CN', { hour12: false }) : '—'
  document.getElementById('footer-note').textContent = `数据生成时间：${generated} · 内容来自公开信源，版权归原作者所有`
}

/** 渲染分类筛选条。 */
function renderChips(data) {
  const items = data.items ?? []
  const counts = categoryCounts(items)
  const names = ['全部', ...counts.keys()]
  chipsEl.innerHTML = names
    .map(
      (name) =>
        `<button type="button" class="chip${name === state.category ? ' active' : ''}" role="tab" ` +
        `aria-selected="${name === state.category}" data-category="${escapeHtml(name)}">` +
        `${escapeHtml(name)}<span class="count">${name === '全部' ? items.length : counts.get(name)}</span></button>`,
    )
    .join('')
}

/** 按分类与关键词过滤后的列表。 */
function filteredItems() {
  const items = state.data?.items ?? []
  const keyword = state.keyword.trim().toLowerCase()
  return items.filter((item) => {
    if (state.category !== '全部' && item.category !== state.category) return false
    if (!keyword) return true
    return `${item.title} ${item.summary} ${item.source} ${item.category}`.toLowerCase().includes(keyword)
  })
}

/** 渲染新闻卡片。 */
function renderList() {
  const items = filteredItems()
  emptyEl.hidden = items.length > 0
  listEl.innerHTML = items
    .map((item) => {
      const hot = (item.score ?? 0) >= 80 ? '<span class="badge hot">重点关注</span>' : ''
      return (
        '<article class="news-item">' +
        '<div class="news-top">' +
        `<span class="badge">${escapeHtml(item.category)}</span>${hot}` +
        `<time datetime="${escapeHtml(item.publishedAt)}">${escapeHtml(item.publishedAt)}</time>` +
        '<span>·</span>' +
        `<span>${escapeHtml(item.source)}</span>` +
        '</div>' +
        `<h2><a href="${safeUrl(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a></h2>` +
        (item.summary ? `<p>${escapeHtml(item.summary)}</p>` : '') +
        '<div class="news-meta">' +
        `<span>${escapeHtml(item.source)}</span>` +
        `<a href="${safeUrl(item.url)}" target="_blank" rel="noopener">阅读原文 ↗</a>` +
        '</div>' +
        '</article>'
      )
    })
    .join('')
}

/** 绑定分类与搜索交互。 */
function bindEvents() {
  chipsEl.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-category]')
    if (!button) return
    state.category = button.dataset.category
    renderChips(state.data)
    renderList()
  })
  searchEl.addEventListener('input', () => {
    state.keyword = searchEl.value
    renderList()
  })
}

/** 启动：读取数据并首次渲染；失败时给出可操作的空状态，不显示假数据。 */
async function main() {
  try {
    const response = await fetch('./data/news.json', { cache: 'no-store' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    state.data = await response.json()
    renderHeader(state.data)
    renderChips(state.data)
    bindEvents()
    renderList()
  } catch (error) {
    listEl.innerHTML = ''
    emptyEl.hidden = false
    emptyEl.textContent = '数据加载失败，请稍后刷新重试。'
    console.error(error)
  }
}

void main()
