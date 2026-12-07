import {
  adoptStyleSheet,
  type ApplicationHost,
  type ApplicationUIContext,
  defineApplicationUI,
  type StoreReader
} from '@lite-wiki/core'
import { documentsBundleId, parseDocumentReference, readWikiDocuments } from '@lite-wiki/wiki-domain/helpers'
import sheet from './main.css' with { type: 'css' }

type Localization = Pick<ApplicationHost['localization'], 'on' | 't'>

type Tiddler = {
  id: string
  contentType: string
  path: string
  searchText: string
  source: string
  title: string
  updatedAt: string
}

type UILabels = {
  allTiddlers: string
  collapseAll: string
  emptySearch: string
  emptyStory: string
  recentTiddlers: string
  searchPlaceholder: string
  uiDescription: string
  uiTitle: string
  sourceOnly: string
  tiddlerCount: (count: number) => string
  updatedAt: string
}

type UIState = {
  filter: string
  openIds: string[]
}

type SidebarView = {
  element: HTMLElement
  update(visibleTiddlers: readonly Tiddler[], allTiddlers: readonly Tiddler[]): void
}

export default defineApplicationUI({ mount })

function mount({ application: { resourceStore, localization }, signal, state: session }: ApplicationUIContext): void {
  adoptStyleSheet(document, sheet, signal)
  const container = document.createElement('div')
  document.body.append(container)
  signal.addEventListener('abort', () => container.remove(), { once: true })
  let catalog = readTiddlers(resourceStore)
  const state: UIState = (session.tiddlyWiki as UIState | undefined) ?? {
    filter: '',
    openIds: []
  }
  session.tiddlyWiki = state
  const labels = createLabels(localization)
  const root = document.createElement('div')
  root.className = 'lw-tiddly-ui'
  const header = document.createElement('header')
  header.className = 'lw-tiddly-topbar'
  const content = document.createElement('div')
  content.className = 'lw-tiddly-content'
  const story = document.createElement('main')
  story.className = 'lw-tiddly-story'
  const footer = document.createElement('footer')
  footer.className = 'lw-tiddly-footer'
  let sidebarView: SidebarView | null = null
  let collapsedAll = false
  let languageVersion = 0
  let lastStoryKey: string | null = null
  root.append(header, content)
  container.replaceChildren(root)

  const renderHeader = () => {
    header.replaceChildren()

    const left = document.createElement('div')
    left.className = 'lw-tiddly-topbar-left'
    const homeButton = createActionButton('⌂', labels.allTiddlers, () => {
      collapsedAll = false
      resetFilter()
      state.openIds = []
      renderContent()
    })
    const title = document.createElement('span')
    title.className = 'lw-tiddly-topbar-title'
    title.textContent = labels.uiTitle
    left.append(homeButton, title)

    const right = document.createElement('div')
    right.className = 'lw-tiddly-topbar-right'
    const collapseButton = createActionButton('×', labels.collapseAll, () => {
      collapsedAll = true
      state.openIds = []
      renderContent()
    })
    right.append(collapseButton)
    header.append(left, right)
  }

  const renderContent = () => {
    const { tiddlers, byId, byPath } = catalog
    const visibleTiddlers = filterTiddlers(tiddlers, state.filter)
    state.openIds = state.openIds.filter((id) => byId.has(id))

    if (!collapsedAll && state.openIds.length === 0 && visibleTiddlers.length > 0) {
      state.openIds = [visibleTiddlers[0].id]
    }

    sidebarView?.update(visibleTiddlers, tiddlers)
    const openTiddlers = state.openIds.map((id) => byId.get(id)!)
    const storyKey = `${languageVersion}:${openTiddlers.map((t) => `${t.id}@${t.updatedAt}:${t.title}:${t.source.length}`).join('|')}`
    if (storyKey !== lastStoryKey || story.childElementCount === 0) {
      lastStoryKey = storyKey
      const nextStory = createStoryRiver(
        openTiddlers,
        byPath,
        labels,
        openTiddler,
        (closedId) => {
          state.openIds = state.openIds.filter((id) => id !== closedId)
          if (state.openIds.length === 0) collapsedAll = true
          renderContent()
        },
        () => {
          collapsedAll = true
          state.openIds = []
          renderContent()
        }
      )
      story.replaceChildren(...nextStory.childNodes)
    }
    footer.textContent = labels.tiddlerCount(tiddlers.length)
  }

  const openTiddler = (path: string) => {
    const tiddler = catalog.byPath.get(path)
    if (!tiddler) return
    collapsedAll = false
    if (!state.openIds.includes(tiddler.id)) state.openIds = [...state.openIds, tiddler.id]
    renderContent()
    for (const element of content.querySelectorAll<HTMLElement>('[data-tiddler-path]')) {
      if (element.dataset.tiddlerPath === path) {
        element.scrollIntoView({ behavior: 'smooth', block: 'start' })
        break
      }
    }
  }

  const resetFilter = () => {
    state.filter = ''
    const search = sidebarView?.element.querySelector<HTMLInputElement>('.lw-tiddly-search')
    if (search) search.value = ''
  }
  sidebarView = createSidebarView(labels, state, openTiddler, resetFilter, (value) => {
    state.filter = value
    renderContent()
  })
  content.append(story, sidebarView.element, footer)
  renderHeader()
  renderContent()

  resourceStore.subscribe(
    ({ bundleIds }) => {
      if (!bundleIds.includes(documentsBundleId)) return
      catalog = readTiddlers(resourceStore)
      collapsedAll = false
      lastStoryKey = null
      renderContent()
    },
    { signal }
  )
  const languageChanged = () => {
    languageVersion += 1
    Object.assign(labels, createLabels(localization))
    renderHeader()
    renderContent()
  }
  localization.on('languageChanged', languageChanged)
  signal.addEventListener('abort', () => localization.off('languageChanged', languageChanged), { once: true })
}

function createSidebarView(
  labels: UILabels,
  state: UIState,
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
    siteTitle.textContent = labels.uiTitle
    siteSubtitle.textContent = labels.uiDescription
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
        const recent = allTiddlers.toSorted(
          (left, right) =>
            Date.parse(right.updatedAt || '') - Date.parse(left.updatedAt || '') || compareTiddlers(left, right)
        )[0]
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
      button.dataset.active = state.openIds.includes(tiddler.id) ? 'true' : 'false'
      button.addEventListener('click', () => openTiddler(tiddler.path))
      const title = document.createElement('span')
      title.textContent = tiddler.title
      const path = document.createElement('small')
      path.className = 'lw-tiddly-link-path'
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
  labels: UILabels,
  openTiddler: (path: string) => void,
  closeTiddler: (id: string) => void,
  collapseAll: () => void
): HTMLElement {
  const story = document.createElement('main')
  story.className = 'lw-tiddly-story'

  const storyHeader = document.createElement('div')
  storyHeader.className = 'lw-tiddly-story-header'
  const heading = document.createElement('h1')
  heading.textContent = labels.uiTitle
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
    story.append(createTiddlerCard(tiddler, tiddlersByPath, labels, openTiddler, closeTiddler))
  }
  return story
}

function createTiddlerCard(
  tiddler: Tiddler,
  tiddlersByPath: ReadonlyMap<string, Tiddler>,
  labels: UILabels,
  openTiddler: (path: string) => void,
  closeTiddler: (id: string) => void
): HTMLElement {
  const card = document.createElement('article')
  card.className = 'lw-tiddly-tiddler'
  card.dataset.tiddlerPath = tiddler.path

  const cardHeader = document.createElement('header')
  cardHeader.className = 'lw-tiddly-tiddler-header'
  const titleGroup = document.createElement('div')
  const title = document.createElement('h2')
  title.className = 'lw-tiddly-tiddler-title'
  title.textContent = tiddler.title
  const path = document.createElement('div')
  path.className = 'lw-tiddly-tiddler-path'
  path.textContent = tiddler.path
  titleGroup.append(title, path)

  const closeButton = createActionButton('×', `${labels.collapseAll}: ${tiddler.title}`, () => {
    closeTiddler(tiddler.id)
  })
  closeButton.classList.add('lw-tiddly-icon-button', 'lw-tiddly-tiddler-close')
  cardHeader.append(titleGroup, closeButton)

  const meta = document.createElement('div')
  meta.className = 'lw-tiddly-tiddler-meta'
  meta.append(createBadge(tiddler.contentType))
  if (tiddler.updatedAt) meta.append(createBadge(`${labels.updatedAt} ${formatDate(tiddler.updatedAt)}`))

  const body = document.createElement('div')
  body.className = 'lw-tiddly-tiddler-body'
  if (tiddler.contentType === 'text/markdown') {
    renderMarkdown(body, tiddler.source, tiddler.path, tiddlersByPath, openTiddler)
  } else if (tiddler.contentType === 'text/plain') {
    body.classList.add('lw-tiddly-plain-text')
    body.textContent = tiddler.source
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
  let codeLines: string[] = []

  const flushParagraph = () => {
    if (paragraph.length === 0) return
    const element = document.createElement('p')
    element.className = 'lw-tiddly-markdown-paragraph'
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
    code.textContent = codeLines.length ? `${codeLines.join('\n')}\n` : ''
    container.append(code)
    code = null
    codeLines = []
  }

  for (const line of lines) {
    if (code) {
      if (line.trim().startsWith('```')) flushCode()
      else codeLines.push(line)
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
      element.classList.add('lw-tiddly-markdown-heading')
      if (container.childElementCount === 0) element.classList.add('lw-tiddly-markdown-lead')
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
      if (!quote) {
        quote = document.createElement('blockquote')
        quote.className = 'lw-tiddly-markdown-quote'
      }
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
      const documentPath = resolveDocumentPath(target, currentPath, tiddlersByPath)
      if (documentPath) {
        const link = document.createElement('a')
        link.className = 'lw-tiddly-markdown-link'
        link.href = `#${encodeURIComponent(documentPath)}`
        link.textContent = match[1]
        link.addEventListener('click', (event) => {
          event.preventDefault()
          openTiddler(documentPath)
        })
        container.append(link)
      } else if (/^(https?:|mailto:)/i.test(target) || target.startsWith('#')) {
        const link = document.createElement('a')
        link.className = 'lw-tiddly-markdown-link'
        link.href = target
        link.textContent = match[1]
        if (!target.startsWith('#')) {
          link.target = '_blank'
          link.rel = 'noreferrer noopener'
        }
        container.append(link)
      } else {
        appendText(container, match[1])
      }
    } else if (match[3] !== undefined) {
      const code = document.createElement('code')
      code.className = 'lw-tiddly-inline-code'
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

function readTiddlers(resourceStore: StoreReader) {
  const tiddlers = readWikiDocuments(resourceStore)
    .map(({ id, canonicalPath, contentType, source, title, updatedAt }): Tiddler => ({
      id,
      path: canonicalPath,
      contentType,
      searchText: `${title} ${canonicalPath} ${source}`.toLocaleLowerCase(),
      source,
      title,
      updatedAt
    }))
    .sort(compareTiddlers)
  return {
    tiddlers,
    byId: new Map(tiddlers.map((tiddler) => [tiddler.id, tiddler])),
    byPath: new Map(tiddlers.map((tiddler) => [tiddler.path, tiddler]))
  }
}

function resolveDocumentPath(
  reference: string,
  currentPath: string,
  tiddlersByPath: ReadonlyMap<string, Tiddler>
): string | null {
  if (reference.startsWith('#')) return tiddlersByPath.has(currentPath) ? currentPath : null
  const parsed = parseDocumentReference(reference)
  if (!parsed || reference.startsWith('/')) return null
  if (tiddlersByPath.has(parsed.path)) return parsed.path
  const parentPath = currentPath.split('/')
  parentPath.pop()
  const relativePath = `${parentPath.join('/')}/${parsed.path}`.replace(/^\/+/, '')
  return tiddlersByPath.has(relativePath) ? relativePath : null
}

function filterTiddlers(tiddlers: readonly Tiddler[], filter: string): Tiddler[] {
  const normalized = filter.trim().toLocaleLowerCase()
  if (!normalized) return [...tiddlers]
  return tiddlers.filter((tiddler) => tiddler.searchText.includes(normalized))
}

function createLabels(localization: Localization): UILabels {
  const translate = (key: string): string => localization.t(`@lite-wiki/tiddlywiki-ui:${key}`)
  return {
    allTiddlers: translate('allTiddlers'),
    collapseAll: translate('collapseAll'),
    emptySearch: translate('emptySearch'),
    emptyStory: translate('emptyStory'),
    recentTiddlers: translate('recentTiddlers'),
    searchPlaceholder: translate('searchPlaceholder'),
    uiDescription: translate('uiDescription'),
    uiTitle: translate('uiTitle'),
    sourceOnly: translate('sourceOnly'),
    tiddlerCount: (count) => localization.t('@lite-wiki/tiddlywiki-ui:tiddlerCount', { count }),
    updatedAt: translate('updatedAt')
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
    badge.className = 'lw-tiddly-nav-count'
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

function compareTiddlers(left: Tiddler, right: Tiddler): number {
  return left.path.localeCompare(right.path, 'zh-CN')
}

function formatDate(value: string): string {
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return value
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(timestamp)
}
