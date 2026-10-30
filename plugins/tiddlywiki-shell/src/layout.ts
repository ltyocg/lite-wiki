import {
  applicationRuntimeContext,
  type ApplicationShellContext,
  isTextMimeType,
  localization,
  type StoreReader,
} from '@lite-wiki/core'
import type { OrganizedDocument } from '@lite-wiki/document-organization/document-model.ts'
import { readWorkspaceResources } from '@lite-wiki/document-organization/local-store.ts'
import { createInitialWorkspace } from '@lite-wiki/document-organization/wiki-storage.ts'
import { type OpenDocumentEvent, openDocumentEventName } from '@lite-wiki/wiki-domain/api'
import type { i18n as I18nInstance } from 'i18next'

type Localization = Pick<I18nInstance, 'on' | 't'>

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

export default function mountTiddlyWikiShell({ host, signal, state: session }: ApplicationShellContext): void {
  const container = document.createElement('div')
  document.body.append(container)
  signal.addEventListener('abort', () => container.remove(), { once: true })
  const { resourceStore } = applicationRuntimeContext
  const resources = readWorkspaceResources(resourceStore)
  const documents = createInitialWorkspace(resources).documents
  const state: ShellState = (session.tiddlyWiki as ShellState | undefined) ?? {
    filter: '',
    openPaths: []
  }
  session.tiddlyWiki = state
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
    const tiddlers = readTiddlers(resourceStore, documents)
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
      }
    )
    story.replaceChildren(...nextStory.childNodes)
    footer.textContent = labels.tiddlerCount(tiddlers.length)
  }

  const openTiddler = (path: string) => {
    if (!state.openPaths.includes(path)) state.openPaths = [...state.openPaths, path]
    renderContent()
    for (const element of content.querySelectorAll<HTMLElement>('[data-tiddler-path]')) {
      if (element.dataset.tiddlerPath === path) {
        element.scrollIntoView({ behavior: 'smooth', block: 'start' })
        break
      }
    }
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

  resourceStore.subscribe({}, renderContent, { signal })
  const languageChanged = () => {
    Object.assign(labels, createLabels(localization))
    renderHeader()
    renderContent()
  }
  localization.on('languageChanged', languageChanged)
  signal.addEventListener('abort', () => localization.off('languageChanged', languageChanged), { once: true })
}

function createSidebarView(
  labels: ShellLabels,
  state: ShellState,
  openTiddler: (path: string) => void,
  resetFilter: () => void,
  updateFilter: (value: string) => void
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
    search.ariaLabel = labels.searchPlaceholder
    listTitle.textContent = labels.allTiddlers
    nav.replaceChildren(
      createNavButton(labels.allTiddlers, `${allTiddlers.length}`, () => {
        resetFilter()
        const firstTiddler = allTiddlers[0]
        if (firstTiddler) openTiddler(firstTiddler.path)
      }),
      createNavButton(labels.recentTiddlers, '', () => {
        resetFilter()
        const recent = allTiddlers.toSorted(compareUpdatedAt)[0]
        if (recent) openTiddler(recent.path)
      })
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
  collapseAll: () => void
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
  openTiddler: (path: string) => void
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
  openTiddler: (path: string) => void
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
  openTiddler: (path: string) => void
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

function readTiddlers(resourceStore: StoreReader, documents: readonly OrganizedDocument[]): Tiddler[] {
  return documents
    .map((document) => {
      const resource = resourceStore.getResource(document.id)
      const text = resource && isTextMimeType(resource.content.mimeType) ? resource.content.data : document.source
      return {
        contentType: document.contentType,
        path: document.canonicalPath,
        source: text,
        system: document.system === true,
        tags: document.system === true ? ['system'] : [],
        title: document.title || document.canonicalPath.split('/').at(-1) || document.canonicalPath,
        updatedAt: document.updatedAt
      } satisfies Tiddler
    })
    .toSorted(compareTiddlers)
}

function resolveDocumentPath(
  reference: string,
  currentPath: string,
  tiddlersByPath: ReadonlyMap<string, Tiddler>
): string | null {
  if (reference.startsWith('#')) return tiddlersByPath.has(currentPath) ? currentPath : null
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(reference)) return null
  if (tiddlersByPath.has(reference)) return reference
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
    `${tiddler.title} ${tiddler.path} ${tiddler.source}`.toLocaleLowerCase().includes(normalized)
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
    updatedAt: translate('updatedAt', '更新于')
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
  button.ariaLabel = label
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
  host.events.dispatchEvent(
    new CustomEvent<OpenDocumentEvent>(openDocumentEventName, {
      detail: { path }
    })
  )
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
