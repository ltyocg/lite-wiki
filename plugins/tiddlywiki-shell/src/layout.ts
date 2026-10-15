import {
  type ApplicationResourceEntry,
  applicationResourcesCapabilityId,
  type ApplicationShellContext,
  createHomeResourceUri,
  localizationCapabilityId,
  parseResourceUri,
  type ResourceStore,
  resourceStoreCapabilityId,
} from '@lite-wiki/core'
import { readWorkspaceSeeds } from '@lite-wiki/document-organization/local-store.ts'
import { type OpenDocumentEvent, openDocumentEventName } from '@lite-wiki/wiki-domain'

type Localization = {
  on?: (event: 'languageChanged', listener: () => void) => { off?: () => void } | (() => void)
  t?: (key: string, options?: Record<string, unknown>) => string
}

type WorkspaceDocumentSeed = {
  contentType?: string
  createdAt?: string
  id?: string
  parentId?: string | null
  slug?: string
  source?: string
  system?: boolean
  title?: string
  updatedAt?: string
}

type WorkspaceSeeds = {
  documents?: readonly WorkspaceDocumentSeed[]
}

type Tiddler = {
  contentType: string
  path: string
  source: string
  system: boolean
  tags: string[]
  title: string
  updatedAt: string
}

type ShellLabels = {
  allTiddlers: string
  collapseAll: string
  emptySearch: string
  emptyStory: string
  externalLink: string
  recentTiddlers: string
  searchPlaceholder: string
  shellDescription: string
  shellTitle: string
  sourceOnly: string
  systemTiddler: string
  tiddlerCount: (count: number) => string
  updatedAt: string
}

type ShellState = {
  filter: string
  openPaths: string[]
}

type SidebarView = {
  element: HTMLElement
  update(visibleTiddlers: readonly Tiddler[], allTiddlers: readonly Tiddler[]): void
}

export default function mountTiddlyWikiShell({ container, host }: ApplicationShellContext): void {
  if (!(container instanceof HTMLElement)) {
    throw new Error('TiddlyWiki Shell 需要挂载到 HTMLElement。')
  }

  const resourceStore = host.get<ResourceStore>(resourceStoreCapabilityId)
  const seeds = readWorkspaceSeeds(host.get<readonly ApplicationResourceEntry[]>(applicationResourcesCapabilityId))
  const localization = host.get<Localization>(localizationCapabilityId)
  const state: ShellState = {
    filter: '',
    openPaths: [],
  }
  const labels = createLabels(localization)
  const root = document.createElement('div')
  root.className = 'lw-tiddly-shell'
  const header = document.createElement('header')
  header.className = 'lw-tiddly-topbar'
  const content = document.createElement('div')
  content.className = 'lw-tiddly-content'
  const story = document.createElement('main')
  story.className = 'lw-tiddly-story'
  const footer = document.createElement('footer')
  footer.className = 'lw-tiddly-footer'
  let sidebarView: SidebarView | null = null
  root.append(header, content)
  container.replaceChildren(root)

  const renderHeader = () => {
    header.replaceChildren()

    const left = document.createElement('div')
    left.className = 'lw-tiddly-topbar-left'
    const homeButton = createActionButton('⌂', labels.allTiddlers, () => {
      resetFilter()
      state.openPaths = []
      renderContent()
    })
    const title = document.createElement('span')
    title.className = 'lw-tiddly-topbar-title'
    title.textContent = labels.shellTitle
    left.append(homeButton, title)

    const right = document.createElement('div')
    right.className = 'lw-tiddly-topbar-right'
    const collapseButton = createActionButton('×', labels.collapseAll, () => {
      state.openPaths = []
      renderContent()
    })
    right.append(collapseButton)
    header.append(left, right)
  }

  const renderContent = () => {
    const tiddlers = readTiddlers(resourceStore, seeds)
    const visibleTiddlers = filterTiddlers(tiddlers, state.filter)
    const tiddlersByPath = new Map(tiddlers.map((tiddler) => [tiddler.path, tiddler]))
    state.openPaths = state.openPaths.filter((path) => tiddlersByPath.has(path))

    if (state.openPaths.length === 0 && visibleTiddlers.length > 0) {
      state.openPaths = [visibleTiddlers[0].path]
    }

    sidebarView?.update(visibleTiddlers, tiddlers)
    const nextStory = createStoryRiver(
      state.openPaths.map((path) => tiddlersByPath.get(path)).filter((tiddler): tiddler is Tiddler => Boolean(tiddler)),
      tiddlersByPath,
      state,
      labels,
      openTiddler,
      () => {
        state.openPaths = []
        renderContent()
      },
    )
    story.replaceChildren(...nextStory.childNodes)
    footer.textContent = labels.tiddlerCount(tiddlers.length)
  }

  const openTiddler = (path: string) => {
    if (!state.openPaths.includes(path)) state.openPaths = [...state.openPaths, path]
    renderContent()
    const card = [...content.querySelectorAll<HTMLElement>('[data-tiddler-path]')].find(
      (element) => element.dataset.tiddlerPath === path,
    )
    card?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    dispatchOpenDocument(host, path)
  }

  const resetFilter = () => {
    state.filter = ''
    const search = sidebarView?.element.querySelector<HTMLInputElement>('.lw-tiddly-search')
    if (search) search.value = ''
  }
  const updateFilter = (value: string) => {
    state.filter = value
    renderContent()
  }
  sidebarView = createSidebarView(labels, state, openTiddler, resetFilter, updateFilter)
  content.append(story, sidebarView.element, footer)
  renderHeader()
  renderContent()

  const unsubscribe = resourceStore.subscribe({}, renderContent)
  const languageChanged = localization.on?.('languageChanged', () => {
    Object.assign(labels, createLabels(localization))
    renderHeader()
    renderContent()
  })

  // Shell 生命周期由宿主管理；这里的订阅只依赖页面存在期间的根节点。
  void unsubscribe
  void languageChanged
}

function createSidebarView(
  labels: ShellLabels,
  state: ShellState,
  openTiddler: (path: string) => void,
  resetFilter: () => void,
  updateFilter: (value: string) => void,
): SidebarView {
  const sidebar = document.createElement('aside')
  sidebar.className = 'lw-tiddly-sidebar'

  const sidebarHeader = document.createElement('div')
  sidebarHeader.className = 'lw-tiddly-sidebar-header'
  const siteTitle = document.createElement('h1')
  siteTitle.className = 'lw-tiddly-site-title'
  const siteSubtitle = document.createElement('p')
  siteSubtitle.className = 'lw-tiddly-site-subtitle'
  sidebarHeader.append(siteTitle, siteSubtitle)

  const search = document.createElement('input')
  search.className = 'lw-tiddly-search'
  search.type = 'search'
  search.addEventListener('input', () => updateFilter(search.value))

  const searchBox = document.createElement('div')
  searchBox.className = 'lw-tiddly-search-box'
  searchBox.append(search)

  const nav = document.createElement('nav')
  nav.className = 'lw-tiddly-nav'

  const listTitle = document.createElement('h2')
  listTitle.className = 'lw-tiddly-sidebar-title'

  const list = document.createElement('div')
  list.className = 'lw-tiddly-tiddler-list'

  const update = (visibleTiddlers: readonly Tiddler[], allTiddlers: readonly Tiddler[]) => {
    siteTitle.textContent = labels.shellTitle
    siteSubtitle.textContent = labels.shellDescription
    search.placeholder = labels.searchPlaceholder
    search.setAttribute('aria-label', labels.searchPlaceholder)
    listTitle.textContent = labels.allTiddlers
    nav.replaceChildren(
      createNavButton(labels.allTiddlers, `${allTiddlers.length}`, () => {
        resetFilter()
        const firstTiddler = allTiddlers[0]
        if (firstTiddler) openTiddler(firstTiddler.path)
      }),
      createNavButton(labels.recentTiddlers, '', () => {
        resetFilter()
        const recent = [...allTiddlers].sort(compareUpdatedAt)[0]
        if (recent) openTiddler(recent.path)
      }),
    )
    list.replaceChildren()
    if (visibleTiddlers.length === 0) {
      const empty = document.createElement('p')
      empty.className = 'lw-tiddly-muted'
      empty.textContent = labels.emptySearch
      list.append(empty)
      return
    }
    for (const tiddler of visibleTiddlers) {
      const button = document.createElement('button')
      button.className = 'lw-tiddly-tiddler-link'
      button.type = 'button'
      button.dataset.active = state.openPaths.includes(tiddler.path) ? 'true' : 'false'
      button.addEventListener('click', () => openTiddler(tiddler.path))
      const title = document.createElement('span')
      title.textContent = tiddler.title
      const path = document.createElement('small')
      path.textContent = tiddler.path
      button.append(title, path)
      list.append(button)
    }
  }

  sidebar.append(sidebarHeader, searchBox, nav, listTitle, list)
  return { element: sidebar, update }
}

function createStoryRiver(
  tiddlers: readonly Tiddler[],
  tiddlersByPath: ReadonlyMap<string, Tiddler>,
  state: ShellState,
  labels: ShellLabels,
  openTiddler: (path: string) => void,
  collapseAll: () => void,
): HTMLElement {
  const story = document.createElement('main')
  story.className = 'lw-tiddly-story'

  const storyHeader = document.createElement('div')
  storyHeader.className = 'lw-tiddly-story-header'
  const heading = document.createElement('h1')
  heading.textContent = labels.shellTitle
  const collapseButton = createActionButton('×', labels.collapseAll, () => {
    collapseAll()
  })
  collapseButton.classList.add('lw-tiddly-icon-button')
  storyHeader.append(heading, collapseButton)
  story.append(storyHeader)

  if (tiddlers.length === 0) {
    story.append(createEmptyStory(labels.emptyStory))
    return story
  }

  for (const tiddler of tiddlers) {
    story.append(createTiddlerCard(tiddler, tiddlersByPath, state, labels, openTiddler))
  }
  return story
}

function createTiddlerCard(
  tiddler: Tiddler,
  tiddlersByPath: ReadonlyMap<string, Tiddler>,
  state: ShellState,
  labels: ShellLabels,
  openTiddler: (path: string) => void,
): HTMLElement {
  const card = document.createElement('article')
  card.className = 'lw-tiddly-tiddler'
  card.dataset.tiddlerPath = tiddler.path

  const cardHeader = document.createElement('header')
  cardHeader.className = 'lw-tiddly-tiddler-header'
  const titleGroup = document.createElement('div')
  const title = document.createElement('h2')
  title.textContent = tiddler.title
  const path = document.createElement('div')
  path.className = 'lw-tiddly-tiddler-path'
  path.textContent = tiddler.path
  titleGroup.append(title, path)

  const closeButton = createActionButton('×', `${labels.collapseAll}: ${tiddler.title}`, () => {
    state.openPaths = state.openPaths.filter((pathValue) => pathValue !== tiddler.path)
    card.remove()
  })
  closeButton.classList.add('lw-tiddly-icon-button')
  cardHeader.append(titleGroup, closeButton)

  const meta = document.createElement('div')
  meta.className = 'lw-tiddly-tiddler-meta'
  if (tiddler.system) meta.append(createBadge(labels.systemTiddler))
  meta.append(createBadge(tiddler.contentType))
  if (tiddler.updatedAt) meta.append(createBadge(`${labels.updatedAt} ${formatDate(tiddler.updatedAt)}`))
  for (const tag of tiddler.tags) meta.append(createBadge(`#${tag}`))

  const body = document.createElement('div')
  body.className = 'lw-tiddly-tiddler-body'
  if (tiddler.contentType === 'text/markdown') {
    renderMarkdown(body, tiddler.source, tiddler.path, tiddlersByPath, openTiddler)
  } else {
    const notice = document.createElement('p')
    notice.className = 'lw-tiddly-source-notice'
    notice.textContent = labels.sourceOnly
    const source = document.createElement('pre')
    source.className = 'lw-tiddly-source'
    source.textContent = tiddler.source
    body.append(notice, source)
  }

  card.append(cardHeader, meta, body)
  return card
}

function renderMarkdown(
  container: HTMLElement,
  source: string,
  currentPath: string,
  tiddlersByPath: ReadonlyMap<string, Tiddler>,
  openTiddler: (path: string) => void,
): void {
  const lines = source.replaceAll('\r\n', '\n').split('\n')
  let paragraph: string[] = []
  let list: HTMLUListElement | null = null
  let quote: HTMLQuoteElement | null = null
  let code: HTMLPreElement | null = null

  const flushParagraph = () => {
    if (paragraph.length === 0) return
    const element = document.createElement('p')
    appendInlineMarkdown(element, paragraph.join(' '), currentPath, tiddlersByPath, openTiddler)
    container.append(element)
    paragraph = []
  }
  const flushList = () => {
    if (!list) return
    container.append(list)
    list = null
  }
  const flushQuote = () => {
    if (!quote) return
    container.append(quote)
    quote = null
  }
  const flushCode = () => {
    if (!code) return
    container.append(code)
    code = null
  }

  for (const line of lines) {
    if (code) {
      if (line.trim().startsWith('```')) flushCode()
      else code.textContent += `${line}\n`
      continue
    }
    if (line.trim().startsWith('```')) {
      flushParagraph()
      flushList()
      flushQuote()
      code = document.createElement('pre')
      code.className = 'lw-tiddly-code'
      continue
    }
    if (line.trim() === '') {
      flushParagraph()
      flushList()
      flushQuote()
      continue
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line)
    if (heading) {
      flushParagraph()
      flushList()
      flushQuote()
      const element = document.createElement(`h${heading[1].length}`)
      appendInlineMarkdown(element, heading[2], currentPath, tiddlersByPath, openTiddler)
      container.append(element)
      continue
    }

    const bullet = /^\s*[-*+]\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line)
    if (bullet) {
      flushParagraph()
      flushQuote()
      list ??= document.createElement('ul')
      const item = document.createElement('li')
      appendInlineMarkdown(item, bullet[1], currentPath, tiddlersByPath, openTiddler)
      list.append(item)
      continue
    }

    const quoteLine = /^\s*>\s?(.*)$/.exec(line)
    if (quoteLine) {
      flushParagraph()
      flushList()
      quote ??= document.createElement('blockquote')
      appendInlineMarkdown(quote, quoteLine[1], currentPath, tiddlersByPath, openTiddler)
      quote.append(document.createElement('br'))
      continue
    }

    flushList()
    flushQuote()
    paragraph.push(line.trim())
  }

  flushParagraph()
  flushList()
  flushQuote()
  flushCode()
}

function appendInlineMarkdown(
  container: HTMLElement,
  source: string,
  currentPath: string,
  tiddlersByPath: ReadonlyMap<string, Tiddler>,
  openTiddler: (path: string) => void,
): void {
  const tokenPattern = /\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|~~([^~]+)~~/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = tokenPattern.exec(source))) {
    appendText(container, source.slice(lastIndex, match.index))
    if (match[1] !== undefined) {
      const target = match[2].trim().replace(/^<|>$/g, '')
      const link = document.createElement('a')
      link.href = target
      link.textContent = match[1]
      const documentPath = resolveDocumentPath(target, currentPath, tiddlersByPath)
      if (documentPath) {
        link.href = `#${encodeURIComponent(documentPath)}`
        link.addEventListener('click', (event) => {
          event.preventDefault()
          openTiddler(documentPath)
        })
      } else if (/^(https?:|mailto:)/i.test(target)) {
        link.target = '_blank'
        link.rel = 'noreferrer noopener'
      }
      container.append(link)
    } else if (match[3] !== undefined) {
      const code = document.createElement('code')
      code.textContent = match[3]
      container.append(code)
    } else if (match[4] !== undefined) {
      const strong = document.createElement('strong')
      strong.textContent = match[4]
      container.append(strong)
    } else if (match[5] !== undefined) {
      const deleted = document.createElement('del')
      deleted.textContent = match[5]
      container.append(deleted)
    }
    lastIndex = match.index + match[0].length
  }
  appendText(container, source.slice(lastIndex))
}

function readTiddlers(resourceStore: ResourceStore, seeds: WorkspaceSeeds): Tiddler[] {
  const source = resourceStore.read('lw://state/workspace/documents.json')
  const records = source?.kind === 'text' ? parseDocumentRecords(source.text) : [...(seeds.documents ?? [])]
  const paths = buildCanonicalPaths(records)
  return records
    .map((record) => {
      const path = paths.get(record.id ?? '')
      if (!path) return null
      const resource = resourceStore.read(createHomeResourceUri(path))
      const text = typeof record.source === 'string' ? record.source : resource?.kind === 'text' ? resource.text : ''
      return {
        contentType: record.contentType === 'text/markdown' ? 'text/markdown' : 'text/mdx',
        path,
        source: text,
        system: record.system === true,
        tags: record.system === true ? ['system'] : [],
        title: record.title?.trim() || path.split('/').at(-1) || path,
        updatedAt: record.updatedAt ?? '',
      } satisfies Tiddler
    })
    .filter((tiddler): tiddler is Tiddler => Boolean(tiddler))
    .sort(compareTiddlers)
}

function parseDocumentRecords(text: string): WorkspaceDocumentSeed[] {
  try {
    const value = JSON.parse(text) as { documents?: unknown }
    if (!Array.isArray(value.documents)) return []
    return value.documents.filter(isDocumentRecord)
  } catch {
    return []
  }
}

function isDocumentRecord(value: unknown): value is WorkspaceDocumentSeed {
  return Boolean(value && typeof value === 'object' && typeof (value as WorkspaceDocumentSeed).id === 'string')
}

function buildCanonicalPaths(records: readonly WorkspaceDocumentSeed[]): Map<string, string> {
  const byId = new Map(records.flatMap((record) => (record.id ? [[record.id, record] as const] : [])))
  const paths = new Map<string, string>()
  const visiting = new Set<string>()

  const resolve = (id: string): string | null => {
    const cached = paths.get(id)
    if (cached) return cached
    if (visiting.has(id)) return null
    const record = byId.get(id)
    if (!record) return null
    visiting.add(id)
    const slug = normalizePathSegment(record.slug || record.title || id)
    const parentPath = record.parentId ? resolve(record.parentId) : null
    visiting.delete(id)
    if (!slug || (record.parentId && !parentPath)) return null
    const path = parentPath ? `${parentPath}/${slug}` : slug
    paths.set(id, path)
    return path
  }

  for (const record of records) if (record.id) resolve(record.id)
  return paths
}

function resolveDocumentPath(
  reference: string,
  currentPath: string,
  tiddlersByPath: ReadonlyMap<string, Tiddler>,
): string | null {
  if (reference.startsWith('#')) return tiddlersByPath.has(currentPath) ? currentPath : null
  const parsed = parseResourceUri(reference)
  if (parsed?.host === 'home') return tiddlersByPath.has(parsed.path) ? parsed.path : null
  if (reference.startsWith('lw://')) return null
  if (/^(?:[a-z]+:|\/)/i.test(reference)) return null
  const directPath = reference.split('#', 1)[0].trim()
  if (tiddlersByPath.has(directPath)) return directPath
  const parentPath = currentPath.split('/')
  parentPath.pop()
  const relativePath = `${parentPath.join('/')}/${directPath}`.replace(/^\/+/, '')
  return tiddlersByPath.has(relativePath) ? relativePath : null
}

function filterTiddlers(tiddlers: readonly Tiddler[], filter: string): Tiddler[] {
  const normalized = filter.trim().toLocaleLowerCase()
  if (!normalized) return [...tiddlers]
  return tiddlers.filter((tiddler) =>
    `${tiddler.title} ${tiddler.path} ${tiddler.source}`.toLocaleLowerCase().includes(normalized),
  )
}

function createLabels(localization: Localization): ShellLabels {
  const translate = (key: string, defaultValue: string): string =>
    localization.t?.(`@lite-wiki/tiddlywiki-shell:${key}`, { defaultValue }) ?? defaultValue
  return {
    allTiddlers: translate('allTiddlers', '所有条目'),
    collapseAll: translate('collapseAll', '收起全部'),
    emptySearch: translate('emptySearch', '没有匹配的条目。'),
    emptyStory: translate('emptyStory', '从左侧选择一个条目开始阅读。'),
    externalLink: translate('externalLink', '外部链接'),
    recentTiddlers: translate('recentTiddlers', '最近更新'),
    searchPlaceholder: translate('searchPlaceholder', '搜索条目、路径或正文…'),
    shellDescription: translate('shellDescription', '基于 LiteWiki 内核能力的只读 Shell'),
    shellTitle: translate('shellTitle', 'LiteWiki Tiddlers'),
    sourceOnly: translate('sourceOnly', '此内容类型在当前 Shell 中以源码形式展示。'),
    systemTiddler: translate('systemTiddler', '系统条目'),
    tiddlerCount: (count) => translate('tiddlerCount', `${count} 个条目`).replace('{{count}}', String(count)),
    updatedAt: translate('updatedAt', '更新于'),
  }
}

function createNavButton(label: string, count: string, onClick: () => void): HTMLElement {
  const button = document.createElement('button')
  button.className = 'lw-tiddly-nav-button'
  button.type = 'button'
  button.addEventListener('click', onClick)
  const text = document.createElement('span')
  text.textContent = label
  button.append(text)
  if (count) {
    const badge = document.createElement('small')
    badge.textContent = count
    button.append(badge)
  }
  return button
}

function createActionButton(text: string, label: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.className = 'lw-tiddly-action-button'
  button.type = 'button'
  button.title = label
  button.setAttribute('aria-label', label)
  button.textContent = text
  button.addEventListener('click', onClick)
  return button
}

function createBadge(text: string): HTMLElement {
  const badge = document.createElement('span')
  badge.className = 'lw-tiddly-badge'
  badge.textContent = text
  return badge
}

function createEmptyStory(text: string): HTMLElement {
  const empty = document.createElement('div')
  empty.className = 'lw-tiddly-empty'
  empty.textContent = text
  return empty
}

function appendText(container: HTMLElement, text: string): void {
  if (text) container.append(document.createTextNode(text))
}

function dispatchOpenDocument(host: ApplicationShellContext['host'], path: string): void {
  const resourcePath = createHomeResourceUri(path)
  host.events.emit<OpenDocumentEvent>(openDocumentEventName, { path: resourcePath })
}

function normalizePathSegment(value: string): string {
  return value.trim().replaceAll('/', '／').replaceAll('\\', '／')
}

function compareTiddlers(left: Tiddler, right: Tiddler): number {
  return left.path.localeCompare(right.path, 'zh-CN')
}

function compareUpdatedAt(left: Tiddler, right: Tiddler): number {
  return Date.parse(right.updatedAt || '') - Date.parse(left.updatedAt || '') || compareTiddlers(left, right)
}

function formatDate(value: string): string {
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return value
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(timestamp)
}
