import {CodeEditor} from '$:/core/code-editor.tsx'
import useColorScheme, {type ColorScheme} from '$:/core/ui/hooks/useColorScheme.ts'
import {DocumentRenderer} from '$:/features/wiki/components/DocumentRenderer.tsx'
import {CONTENT_TYPE_OPTIONS, countCharacters, createInitialDraftBody, getContentTypeLabel, getDocumentIcon, getEditorPlaceholder, normalizeTitle} from '$:/features/wiki/lib/wiki-content.ts'
import {createInitialWorkspace, ensureUniqueTitle, suggestUntitledTitle} from '$:/features/wiki/lib/wiki-storage.ts'
import type {EditorState, LiteWikiDocument, WorkspaceAppProps} from '$:/features/wiki/types.ts'
import {Collapsible} from '@ark-ui/react/collapsible'
import {Field} from '@ark-ui/react/field'
import {ScrollArea} from '@ark-ui/react/scroll-area'
import {Tabs} from '@ark-ui/react/tabs'
import {clsx} from 'clsx'
import {type ChangeEvent, type ReactNode, startTransition, useDeferredValue, useEffect, useState} from 'react'
import {useTranslation} from 'react-i18next'
import stylesheet from './layout.css' with {type: 'css'}

document.adoptedStyleSheets.push(stylesheet)
const newEntryValue = '__lite-wiki-new-entry__'

export default function RootLayout({components, seeds, site}: WorkspaceAppProps) {
  const {t, i18n} = useTranslation()
  const [, userColorScheme] = useColorScheme()
  const [initialWorkspace] = useState(() => createInitialWorkspace(site.storageKey, seeds, components))
  const [documents, setDocuments] = useState<LiteWikiDocument[]>(initialWorkspace.documents)
  const [storyTitles, setStoryTitles] = useState<string[]>(initialWorkspace.storyTitles)
  const [activeStoryKey, setActiveStoryKey] = useState<string | null>(initialWorkspace.activeStoryKey)
  const [searchQuery, setSearchQuery] = useState('')
  const [editorState, setEditorState] = useState<EditorState>(() => {
    const initialDocument = initialWorkspace.documents.find((document) => document.title === initialWorkspace.activeStoryKey)
      ?? initialWorkspace.documents[0]
    return initialDocument
      ? buildEditorState(initialDocument)
      : createNewEditorState(suggestUntitledTitle(initialWorkspace.documents, t), t)
  })
  const deferredSearchQuery = useDeferredValue(searchQuery)

  const activeDocument = activeStoryKey
    ? documents.find((document) => document.title === activeStoryKey) ?? null
    : null
  const filteredDocuments = documents.filter((document) => matchesDocument(document, deferredSearchQuery))
  const visibleStoryKeys = editorState.mode === 'new'
    ? [newEntryValue, ...storyTitles]
    : storyTitles
  const previewDocument = buildPreviewDocument(editorState, t)
  const previewDocuments = buildPreviewDocuments(documents, previewDocument, editorState)
  const knownTitles = new Set(previewDocuments.map((document) => document.title))
  const isDirty = isEditorDirty(editorState, activeDocument)
  const documentCountLabel = t('documentCount', {count: documents.length})
  const openEntryCountLabel = t('openEntryCount', {count: storyTitles.length})
  const componentCountLabel = t('componentCount', {count: components.length})
  const characterCountLabel = t('characterCount', {count: countCharacters(editorState.text)})
  const dateFormatter = new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'short'
  })
  const currentTitle = editorState.title.trim() || t('untitledEntry')
  const activeDocumentBadgeLabel = activeDocument?.system ? t('systemDocument') : t('regularDocument')
  const activeDocumentMeta = activeDocument
    ? t('updatedAt', {value: dateFormatter.format(new Date(activeDocument.updatedAt))})
    : t('threadLocalDraft')
  const pageIcon = editorState.mode === 'new'
    ? '+'
    : activeDocument
      ? getDocumentIcon(activeDocument)
      : getDocumentIcon({system: false, title: currentTitle})
  const createdAtLabel = activeDocument
    ? t('createdAt', {value: dateFormatter.format(new Date(activeDocument.createdAt))})
    : t('editorDraftSavedLocally')
  const pageMetaItems = [
    getContentTypeLabel(t, editorState.contentType),
    activeDocumentBadgeLabel,
    activeDocumentMeta,
    characterCountLabel
  ]

  useEffect(() => {
    if (activeStoryKey === newEntryValue) {
      return
    }

    if (!activeDocument) {
      if (documents.length === 0) {
        setEditorState(createNewEditorState(suggestUntitledTitle(documents, t), t))
        setActiveStoryKey(newEntryValue)
      }
      return
    }

    setEditorState(buildEditorState(activeDocument))
  }, [activeDocument, activeStoryKey, documents, t])

  const createEntry = (suggestedTitle?: string) => {
    const nextTitle = suggestedTitle && normalizeTitle(suggestedTitle) !== ''
      ? suggestedTitle
      : suggestUntitledTitle(documents, t)
    setEditorState(createNewEditorState(nextTitle, t))
    setActiveStoryKey(newEntryValue)
  }

  const openDocument = (title: string) => {
    const existingDocument = documents.find((document) => document.title === title)
    if (!existingDocument) {
      createEntry(title)
      return
    }

    if (!storyTitles.includes(title)) {
      setStoryTitles([...storyTitles, title])
    }
    setActiveStoryKey(title)
  }

  const saveDocument = () => {
    const rawTitle = normalizeTitle(editorState.title)
    const fallbackTitle = rawTitle || t('untitledEntry')
    const title = ensureUniqueTitle(fallbackTitle, documents, editorState.originalTitle)
    const now = new Date().toISOString()
    const nextDocument: LiteWikiDocument = {
      contentType: editorState.contentType,
      createdAt: activeDocument?.createdAt ?? now,
      ...(activeDocument?.system ? {system: true} : {}),
      text: editorState.text,
      title,
      updatedAt: now
    }

    const nextDocuments = editorState.mode === 'new'
      ? [nextDocument, ...documents]
      : documents.map((document) => document.title === editorState.originalTitle ? nextDocument : document)
    const nextStoryTitles = storyTitles
      .map((titleValue) => titleValue === editorState.originalTitle ? title : titleValue)
      .filter((titleValue, index, values) => values.indexOf(titleValue) === index)

    if (editorState.mode === 'new' && !nextStoryTitles.includes(title)) {
      nextStoryTitles.unshift(title)
    }

    persistDocuments(site.storageKey, nextDocuments)
    setDocuments(nextDocuments)
    setStoryTitles(nextStoryTitles)
    setActiveStoryKey(title)
  }

  const cancelEditing = () => {
    if (editorState.mode === 'new') {
      setActiveStoryKey(storyTitles[0] ?? documents[0]?.title ?? null)
      return
    }

    if (activeDocument) {
      setEditorState(buildEditorState(activeDocument))
    }
  }

  const deleteDocument = () => {
    const targetTitle = editorState.mode === 'new' ? editorState.title : editorState.originalTitle
    if (!targetTitle) return

    if (editorState.mode === 'new') {
      cancelEditing()
      return
    }

    if (!window.confirm(t('confirmDeleteEntry', {title: targetTitle}))) {
      return
    }

    const nextDocuments = documents.filter((document) => document.title !== targetTitle)
    const nextStoryTitles = storyTitles.filter((title) => title !== targetTitle)
    persistDocuments(site.storageKey, nextDocuments)
    setDocuments(nextDocuments)
    setStoryTitles(nextStoryTitles)
    setActiveStoryKey(nextStoryTitles[0] ?? nextDocuments[0]?.title ?? null)
  }

  return (
    <main className="lw-shell">
      <aside className="lw-sidebar">
        <div className="lw-sidebar__header">
          <div className="lw-sidebar__brand">
            <span className="lw-sidebar__brand-mark">L</span>
            <div className="lw-sidebar__brand-copy">
              <p className="lw-eyebrow">{t('workspaceProjectLabel')}</p>
              <h1 className="lw-sidebar__title">{site.title}</h1>
            </div>
          </div>
          <button
            type="button"
            className="lw-primary-button"
            onClick={() => createEntry()}
          >
            {t('newEntry')}
          </button>
        </div>

        <div className="lw-sidebar__summary">
          <span>{documentCountLabel}</span>
          <span>{openEntryCountLabel}</span>
        </div>

        <Field.Root className="lw-field lw-sidebar__search">
          <Field.Label className="lw-field__label">{t('searchEntries')}</Field.Label>
          <div className="lw-search-shell">
            <Field.Input
              className="lw-input"
              value={searchQuery}
              placeholder={t('searchPlaceholder')}
              onChange={(event) => {
                const nextValue = event.currentTarget.value
                startTransition(() => setSearchQuery(nextValue))
              }}
            />
            {searchQuery
              ? (
                <button
                  type="button"
                  className="lw-ghost-button"
                  onClick={() => setSearchQuery('')}
                >
                  {t('clearSearch')}
                </button>
              )
              : null}
          </div>
        </Field.Root>

        <ScrollArea.Root className="lw-scroll-area">
          <ScrollArea.Viewport className="lw-scroll-area__viewport">
            <ScrollArea.Content className="lw-scroll-area__content">
              <SidebarSection
                count={Math.min(filteredDocuments.length, 6)}
                defaultOpen={true}
                title={t('recentUpdates')}
              >
                <DocumentList
                  activeStoryKey={activeStoryKey}
                  documents={sortDocumentsByTime(filteredDocuments).slice(0, 6)}
                  emptyLabel={t('noMatchedDocuments')}
                  onOpenDocument={openDocument}
                  t={t}
                />
              </SidebarSection>

              <SidebarSection
                count={filteredDocuments.length}
                defaultOpen={true}
                title={t('allEntries')}
              >
                <DocumentList
                  activeStoryKey={activeStoryKey}
                  documents={sortDocumentsByTitle(filteredDocuments)}
                  emptyLabel={t('noMatchedDocuments')}
                  onOpenDocument={openDocument}
                  t={t}
                />
              </SidebarSection>
            </ScrollArea.Content>
          </ScrollArea.Viewport>
          <ScrollArea.Scrollbar className="lw-scrollbar" orientation="vertical">
            <ScrollArea.Thumb className="lw-scrollbar__thumb"/>
          </ScrollArea.Scrollbar>
        </ScrollArea.Root>

        <div className="lw-sidebar__footer">
          <span>{componentCountLabel}</span>
          <span>{t('modeSingleHtmlLocalDrafts')}</span>
        </div>
      </aside>

      <section className="lw-workspace">
        <header className="lw-topbar">
          <div className="lw-breadcrumbs">
            <span className="lw-breadcrumb">{site.title}</span>
            <span className="lw-breadcrumbs__separator">/</span>
            <span className="lw-breadcrumb">{t('projectNavigator')}</span>
            <span className="lw-breadcrumbs__separator">/</span>
            <span className="lw-breadcrumb lw-breadcrumb--current">{currentTitle}</span>
          </div>

          <div className="lw-topbar__actions">
            <span className={clsx('lw-status-pill', isDirty ? 'is-dirty' : 'is-clean')}>
              {isDirty ? t('workspaceDirty') : t('workspaceReady')}
            </span>
            <button
              type="button"
              className="lw-ghost-button"
              onClick={cancelEditing}
            >
              {t('cancel')}
            </button>
            <button
              type="button"
              className="lw-ghost-button lw-ghost-button--danger"
              onClick={deleteDocument}
            >
              {t('delete')}
            </button>
            <button
              type="button"
              className="lw-primary-button"
              onClick={saveDocument}
            >
              {t('save')}
            </button>
          </div>
        </header>

        <div className="lw-workspace__body">
          <div className="lw-page-column">
            <div className="lw-page-canvas">
              <div className="lw-page-hero">
                <div className="lw-page-icon">{pageIcon}</div>
                <div className="lw-page-hero__copy">
                  <p className="lw-eyebrow">{editorState.mode === 'new' ? t('editorNewEntry') : t('activeThread')}</p>
                  <Field.Root className="lw-title-field">
                    <Field.Label className="lw-visually-hidden">{t('titleLabel')}</Field.Label>
                    <Field.Input
                      className="lw-page-title-input"
                      value={editorState.title}
                      placeholder={t('titlePlaceholder')}
                      onChange={(event) => setEditorState({
                        ...editorState,
                        title: event.currentTarget.value
                      })}
                    />
                  </Field.Root>
                </div>
              </div>

              <div className="lw-meta-pills">
                {pageMetaItems.map((item) => (
                  <span key={item} className="lw-meta-pill">{item}</span>
                ))}
                <span className={clsx('lw-meta-pill', isDirty ? 'is-dirty' : 'is-clean')}>
                  {isDirty ? t('workspaceDirty') : t('workspaceReady')}
                </span>
              </div>

              <div className="lw-editor-shell">
                <div className="lw-editor-shell__header">
                  <div>
                    <p className="lw-eyebrow">{t('pageContent')}</p>
                    <h2 className="lw-section-title">{currentTitle}</h2>
                  </div>
                  <span className="lw-editor-shell__meta">{activeDocumentMeta}</span>
                </div>

                <div className="lw-editor-frame">
                  <CodeEditor
                    ariaLabel={t('entryEditorAriaLabel')}
                    contentType={editorState.contentType}
                    minHeight="calc(var(--size-px-14) + var(--size-px-13))"
                    placeholder={getEditorPlaceholder(t, editorState.contentType)}
                    value={editorState.text}
                    onChange={(value) => setEditorState({
                      ...editorState,
                      text: value
                    })}
                  />
                </div>
              </div>
            </div>
          </div>

          <aside className="lw-side-panel">
            <Tabs.Root className="lw-side-tabs" defaultValue="info">
              <Tabs.List className="lw-side-tabs__list">
                <Tabs.Trigger className="lw-side-tabs__trigger" value="info">
                  {t('pageInfo')}
                </Tabs.Trigger>
                <Tabs.Trigger className="lw-side-tabs__trigger" value="preview">
                  {t('pagePreview')}
                </Tabs.Trigger>
                <Tabs.Indicator className="lw-side-tabs__indicator"/>
              </Tabs.List>

              <Tabs.Content className="lw-side-tabs__content" value="info">
                <ScrollArea.Root className="lw-side-scroll">
                  <ScrollArea.Viewport className="lw-side-scroll__viewport">
                    <ScrollArea.Content className="lw-side-scroll__content">
                      <section className="lw-side-section">
                        <p className="lw-side-section__label">{t('pageSettings')}</p>
                        <div className="lw-side-stack">
                          <Field.Root className="lw-field">
                            <Field.Label className="lw-field__label">{t('contentTypeLabel')}</Field.Label>
                            <Field.Select
                              className="lw-select"
                              value={editorState.contentType}
                              onChange={(event: ChangeEvent<HTMLSelectElement>) => setEditorState({
                                ...editorState,
                                contentType: event.currentTarget.value as EditorState['contentType']
                              })}
                            >
                              {CONTENT_TYPE_OPTIONS.map((option) => (
                                <option key={option.value} value={option.value}>
                                  {getContentTypeLabel(t, option.value)}
                                </option>
                              ))}
                            </Field.Select>
                          </Field.Root>
                        </div>
                      </section>

                      <section className="lw-side-section">
                        <p className="lw-side-section__label">{t('workspacePreferences')}</p>
                        <div className="lw-side-stack">
                          <Field.Root className="lw-field">
                            <Field.Label className="lw-field__label">{t('themeLabel')}</Field.Label>
                            <Field.Select
                              className="lw-select"
                              value={userColorScheme.value ?? 'system'}
                              onChange={({currentTarget}) => userColorScheme.set(currentTarget.value === 'system' ? undefined : currentTarget.value as ColorScheme)}
                            >
                              <option value="system">{t('themeOptionSystem')}</option>
                              <option value="light">{t('themeOptionLight')}</option>
                              <option value="dark">{t('themeOptionDark')}</option>
                            </Field.Select>
                          </Field.Root>

                          <Field.Root className="lw-field">
                            <Field.Label className="lw-field__label">{t('languageLabel')}</Field.Label>
                            <Field.Select
                              className="lw-select"
                              value={i18n.resolvedLanguage ?? i18n.language}
                              onChange={(event: ChangeEvent<HTMLSelectElement>) => void i18n.changeLanguage(event.currentTarget.value)}
                            >
                              <option value="zh-CN">{t('languageOptionZhCN')}</option>
                              <option value="en">{t('languageOptionEn')}</option>
                            </Field.Select>
                          </Field.Root>
                        </div>
                      </section>

                      <section className="lw-side-section">
                        <p className="lw-side-section__label">{t('openPages')}</p>
                        <OpenPageList
                          activeStoryKey={activeStoryKey}
                          draftTitle={currentTitle}
                          onSelectDraft={() => setActiveStoryKey(newEntryValue)}
                          onOpenDocument={openDocument}
                          storyKeys={visibleStoryKeys}
                          t={t}
                        />
                      </section>

                      <section className="lw-side-section">
                        <p className="lw-side-section__label">{t('pageInfo')}</p>
                        <div className="lw-side-note">{createdAtLabel}</div>
                        <div className="lw-side-note">{activeDocumentMeta}</div>
                        <div className="lw-side-note">{characterCountLabel}</div>
                        <div className="lw-side-note">{componentCountLabel}</div>
                      </section>
                    </ScrollArea.Content>
                  </ScrollArea.Viewport>
                  <ScrollArea.Scrollbar className="lw-scrollbar" orientation="vertical">
                    <ScrollArea.Thumb className="lw-scrollbar__thumb"/>
                  </ScrollArea.Scrollbar>
                </ScrollArea.Root>
              </Tabs.Content>

              <Tabs.Content className="lw-side-tabs__content" value="preview">
                <ScrollArea.Root className="lw-side-scroll">
                  <ScrollArea.Viewport className="lw-side-scroll__viewport">
                    <ScrollArea.Content className="lw-side-scroll__content">
                      <div className="lw-side-section">
                        <p className="lw-side-section__label">{t('artifactPreview')}</p>
                      </div>
                      <div className="lw-preview-surface">
                        <DocumentRenderer
                          document={previewDocument}
                          documents={previewDocuments}
                          knownTitles={knownTitles}
                          openDocument={openDocument}
                        />
                      </div>
                    </ScrollArea.Content>
                  </ScrollArea.Viewport>
                  <ScrollArea.Scrollbar className="lw-scrollbar" orientation="vertical">
                    <ScrollArea.Thumb className="lw-scrollbar__thumb"/>
                  </ScrollArea.Scrollbar>
                </ScrollArea.Root>
              </Tabs.Content>
            </Tabs.Root>
          </aside>
        </div>
      </section>
    </main>
  )
}

function SidebarSection({children, count, defaultOpen, title}: {
  children: ReactNode
  count: number
  defaultOpen: boolean
  title: string
}) {
  return (
    <Collapsible.Root
      className="lw-sidebar-section"
      defaultOpen={defaultOpen}
    >
      <Collapsible.Trigger className="lw-sidebar-section__trigger">
        <div>
          <h3>{title}</h3>
          <p>{count}</p>
        </div>
        <Collapsible.Indicator className="lw-sidebar-section__indicator">
          ▾
        </Collapsible.Indicator>
      </Collapsible.Trigger>
      <Collapsible.Content className="lw-sidebar-section__content">
        {children}
      </Collapsible.Content>
    </Collapsible.Root>
  )
}

function DocumentList({activeStoryKey, documents, emptyLabel, onOpenDocument, t}: {
  activeStoryKey: string | null
  documents: LiteWikiDocument[]
  emptyLabel: string
  onOpenDocument: (title: string) => void
  t: ReturnType<typeof useTranslation>['t']
}) {
  if (documents.length === 0) {
    return <p className="lw-empty-copy">{emptyLabel}</p>
  }

  return (
    <div className="lw-document-list">
      {documents.map((document) => (
        <button
          key={document.title}
          type="button"
          className={clsx(
            'lw-document-list__item',
            activeStoryKey === document.title && 'is-active'
          )}
          onClick={() => onOpenDocument(document.title)}
        >
          <span className="lw-document-list__icon">{getDocumentIcon(document)}</span>
          <span className="lw-document-list__body">
            <strong>{document.title}</strong>
            <small>{document.system ? t('threadFromSeed') : t('threadLocalDraft')}</small>
          </span>
        </button>
      ))}
    </div>
  )
}

function OpenPageList({activeStoryKey, draftTitle, onSelectDraft, onOpenDocument, storyKeys, t}: {
  activeStoryKey: string | null
  draftTitle: string
  onSelectDraft: () => void
  onOpenDocument: (title: string) => void
  storyKeys: string[]
  t: ReturnType<typeof useTranslation>['t']
}) {
  if (storyKeys.length === 0) {
    return <p className="lw-empty-copy">{t('noOpenPages')}</p>
  }

  return (
    <div className="lw-open-pages">
      {storyKeys.map((storyKey) => {
        const isDraft = storyKey === newEntryValue
        const title = isDraft ? draftTitle : storyKey

        return (
          <button
            key={storyKey}
            type="button"
            className={clsx('lw-open-pages__item', activeStoryKey === storyKey && 'is-active')}
            onClick={() => isDraft ? onSelectDraft() : onOpenDocument(storyKey)}
          >
            <span className="lw-open-pages__icon">{isDraft ? '+' : getDocumentIcon({system: false, title})}</span>
            <span className="lw-open-pages__label">{title}</span>
          </button>
        )
      })}
    </div>
  )
}

function buildEditorState(document: LiteWikiDocument): EditorState {
  return {
    contentType: document.contentType,
    mode: 'edit',
    originalTitle: document.title,
    text: document.text,
    title: document.title
  }
}

function createNewEditorState(title: string, t: ReturnType<typeof useTranslation>['t']): EditorState {
  const normalizedTitle = normalizeTitle(title) || t('untitledEntry')
  return {
    contentType: 'text/mdx',
    mode: 'new',
    originalTitle: null,
    text: createInitialDraftBody(normalizedTitle, t),
    title: normalizedTitle
  }
}

function sortDocumentsByTime(documents: LiteWikiDocument[]) {
  return [...documents].sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
}

function sortDocumentsByTitle(documents: LiteWikiDocument[]) {
  return [...documents].sort((left, right) => left.title.localeCompare(right.title))
}

function matchesDocument(document: LiteWikiDocument, query: string) {
  const normalizedQuery = query.trim().toLocaleLowerCase()
  if (normalizedQuery === '') return true
  return document.title.toLocaleLowerCase().includes(normalizedQuery)
    || document.text.toLocaleLowerCase().includes(normalizedQuery)
}

function persistDocuments(storageKey: string, documents: LiteWikiDocument[]) {
  window.localStorage.setItem(storageKey, JSON.stringify(documents))
}

function isEditorDirty(editorState: EditorState, activeDocument: LiteWikiDocument | null) {
  if (editorState.mode === 'new') {
    return true
  }

  if (!activeDocument) {
    return false
  }

  return editorState.title !== activeDocument.title
    || editorState.text !== activeDocument.text
    || editorState.contentType !== activeDocument.contentType
}

function buildPreviewDocument(
  editorState: EditorState,
  t: ReturnType<typeof useTranslation>['t']
): Pick<LiteWikiDocument, 'contentType' | 'text' | 'title'> {
  return {
    contentType: editorState.contentType,
    text: editorState.text,
    title: normalizeTitle(editorState.title) || t('untitledEntry')
  }
}

function buildPreviewDocuments(
  documents: LiteWikiDocument[],
  previewDocument: Pick<LiteWikiDocument, 'contentType' | 'text' | 'title'>,
  editorState: EditorState
) {
  if (editorState.mode === 'new') {
    return [previewDocument, ...documents]
  }

  return documents.map((document) => document.title === editorState.originalTitle ? {
    ...document,
    ...previewDocument
  } : document)
}
