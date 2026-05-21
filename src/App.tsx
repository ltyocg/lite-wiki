import type {LiteWikiComponent} from '#lite-wiki/runtime'
import escapeHtml from 'escape-html'
import type {TFunction} from 'i18next'
import {startTransition, useDeferredValue, useEffect, useId, useRef, useState} from 'react'
import {useTranslation} from 'react-i18next'
import {CodeEditor} from './core/code-editor.tsx'
import i18n, {normalizeLanguage, SUPPORTED_LANGUAGES, type SupportedLanguage} from './core/i18n.ts'
import {MdxRenderer} from './core/mdx-renderer.tsx'
import {applyThemeMode, loadStoredThemeMode, type ResolvedTheme, resolveThemeMode, THEME_MEDIA_QUERY, THEME_MODES, THEME_STORAGE_KEY, type ThemeMode} from './core/theme.ts'

const NEW_STORY_KEY = '__new_entry__'
const DEFAULT_CONTENT_TYPE = 'text/mdx'

type LiteWikiContentType = 'text/html' | 'text/markdown' | 'text/mdx' | 'text/plain'

type SiteConfig = {
  legacyStorageKeys?: string[]
  title: string
  storageKey: string
}

type LiteWikiDocumentSeed = {
  contentType?: string
  title: string
  text: string
  createdAt: string
  updatedAt: string
  system?: boolean
}

type LiteWikiDocument = Omit<LiteWikiDocumentSeed, 'contentType'> & {
  contentType: LiteWikiContentType
}

type EditorState = {
  contentType: LiteWikiContentType
  mode: 'new' | 'edit'
  originalTitle: string | null
  title: string
  text: string
}

type StoryTabItem = {
  key: string
  title: string
  subtitle: string
  dirty: boolean
  system: boolean
}

type WorkspaceViewMode = 'stacked' | 'tabs'

type InitialWorkspaceState = {
  activeStoryKey: string | null
  documents: LiteWikiDocument[]
  storyTitles: string[]
}

type WorkspaceHeaderProps = {
  currentWorkspaceTitle: string | null
  documentCount: number
  filteredDocumentCount: number
  language: SupportedLanguage
  query: string
  siteTitle: string
  themeMode: ThemeMode
  t: TFunction
  workspaceViewMode: WorkspaceViewMode
  onCreateDocument: () => void
  onLanguageChange: (language: SupportedLanguage) => void
  onQueryClear: () => void
  onQueryChange: (value: string) => void
  onThemeModeChange: (themeMode: ThemeMode) => void
  onWorkspaceViewModeChange: (mode: WorkspaceViewMode) => void
}

type HeaderSelectFieldProps = {
  className: string
  label: string
  options: Array<{label: string, value: string}>
  value: string
  onChange: (value: string) => void
}

export function App({components, seeds, site}: {
  components: LiteWikiComponent[]
  seeds: LiteWikiDocumentSeed[]
  site: SiteConfig
}) {
  const {t} = useTranslation()
  const legacyStorageKeys = site.legacyStorageKeys ?? []
  const initialWorkspaceRef = useRef<InitialWorkspaceState | null>(null)
  if (initialWorkspaceRef.current === null) {
    initialWorkspaceRef.current = createInitialWorkspace(site.storageKey, legacyStorageKeys, seeds, components)
  }

  const initialWorkspace = initialWorkspaceRef.current
  const [documents, setDocuments] = useState<LiteWikiDocument[]>(initialWorkspace.documents)
  const [query, setQuery] = useState('')
  const [storyTitles, setStoryTitles] = useState<string[]>(initialWorkspace.storyTitles)
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => loadStoredThemeMode())
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => resolveThemeMode(loadStoredThemeMode()))
  const [workspaceViewMode, setWorkspaceViewMode] = useState<WorkspaceViewMode>(() => loadWorkspaceViewMode(site.storageKey))
  const [activeStoryKey, setActiveStoryKey] = useState<string | null>(initialWorkspace.activeStoryKey)
  const [editorState, setEditorState] = useState<EditorState | null>(null)
  const [fullscreenStoryKey, setFullscreenStoryKey] = useState<string | null>(null)

  const language = normalizeAppLanguage(i18n.resolvedLanguage ?? i18n.language)
  const deferredQuery = useDeferredValue(query.trim().toLowerCase())
  const knownTitles = new Set(documents.map((document) => document.title))
  const filteredDocuments = [...documents]
    .sort((left, right) => left.title.localeCompare(right.title, getSortLocale(language)))
    .filter((document) => {
      if (deferredQuery === '') return true
      const haystack = `${document.title}\n${document.text}`.toLowerCase()
      return haystack.includes(deferredQuery)
    })
  const recentDocuments = [...documents]
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
    .slice(0, 6)
  const storyDocuments = storyTitles
    .map((title) => documents.find((document) => document.title === title) ?? null)
    .filter((document): document is LiteWikiDocument => document !== null)
  const activeDocument = activeStoryKey === null || activeStoryKey === NEW_STORY_KEY
    ? null
    : documents.find((document) => document.title === activeStoryKey) ?? null
  const activeDraftTitle = editorState ? normalizeTitle(editorState.title) : ''
  const storyTabItems: StoryTabItem[] = [
    ...(editorState?.mode === 'new'
      ? [{
        key: NEW_STORY_KEY,
        title: activeDraftTitle || t('untitledEntry'),
        subtitle: getContentTypeLabel(t, editorState.contentType),
        dirty: true,
        system: false,
      }]
      : []),
    ...storyDocuments.map((document) => ({
      key: document.title,
      title: editorState?.mode === 'edit' && editorState.originalTitle === document.title
        ? activeDraftTitle || t('untitledEntry')
        : document.title,
      subtitle: getContentTypeLabel(
        t,
        editorState?.mode === 'edit' && editorState.originalTitle === document.title
          ? editorState.contentType
          : document.contentType,
      ),
      dirty: editorState?.mode === 'edit' && editorState.originalTitle === document.title,
      system: document.system ?? false,
    })),
  ]
  const currentWorkspaceTitle = activeStoryKey === NEW_STORY_KEY
    ? activeDraftTitle || t('untitledEntry')
    : activeDocument?.title ?? null
  const isTabbedView = workspaceViewMode === 'tabs'

  useEffect(() => {
    const availableTitles = new Set(documents.map((document) => document.title))

    setStoryTitles((currentTitles) => {
      const nextTitles = currentTitles.filter((title) => availableTitles.has(title))
      return areSameTitles(currentTitles, nextTitles) ? currentTitles : nextTitles
    })

    setActiveStoryKey((currentKey) => {
      if (currentKey === NEW_STORY_KEY) return currentKey
      if (currentKey && availableTitles.has(currentKey)) return currentKey
      const nextOpenTitle = storyTitles.find((title) => availableTitles.has(title)) ?? null
      return nextOpenTitle
    })
  }, [documents, storyTitles])

  useEffect(() => {
    const syncTheme = () => {
      setResolvedTheme(applyThemeMode(themeMode))
      window.localStorage.setItem(THEME_STORAGE_KEY, themeMode)
    }

    syncTheme()
    if (themeMode !== 'system') return

    const mediaQuery = window.matchMedia(THEME_MEDIA_QUERY)
    const handleChange = () => {
      setResolvedTheme(applyThemeMode('system'))
    }

    mediaQuery.addEventListener('change', handleChange)
    return () => {
      mediaQuery.removeEventListener('change', handleChange)
    }
  }, [themeMode])

  useEffect(() => {
    window.localStorage.setItem(site.storageKey, JSON.stringify(documents))
  }, [documents, site.storageKey])

  useEffect(() => {
    window.localStorage.setItem(getWorkspaceViewStorageKey(site.storageKey), workspaceViewMode)
  }, [site.storageKey, workspaceViewMode])

  useEffect(() => {
    if (!fullscreenStoryKey) return

    const previousOverflow = document.body.style.overflow
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setFullscreenStoryKey(null)
      }
    }

    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKeyDown)

    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [fullscreenStoryKey])

  useEffect(() => {
    if (!fullscreenStoryKey) return

    if (fullscreenStoryKey === NEW_STORY_KEY) {
      if (editorState?.mode !== 'new') {
        setFullscreenStoryKey(null)
      }
      return
    }

    const documentExists = documents.some((document) => document.title === fullscreenStoryKey)
    const editorMatches = editorState?.mode === 'edit' && editorState.originalTitle === fullscreenStoryKey
    if (!documentExists && !editorMatches) {
      setFullscreenStoryKey(null)
    }
  }, [documents, editorState, fullscreenStoryKey])

  const openDocument = (title: string) => {
    const targetDocument = documents.find((document) => document.title === title) ?? null

    if (!targetDocument) {
      startTransition(() => {
        setEditorState({
          contentType: DEFAULT_CONTENT_TYPE,
          mode: 'new',
          originalTitle: null,
          title,
          text: createInitialDraftBody(title, t),
        })
        setActiveStoryKey(NEW_STORY_KEY)
      })
      return
    }

    startTransition(() => {
      setStoryTitles((currentTitles) => currentTitles.includes(title) ? currentTitles : [title, ...currentTitles])
      setActiveStoryKey(title)
    })
  }

  const closeDocument = (title: string) => {
    startTransition(() => {
      const nextTitles = storyTitles.filter((storyTitle) => storyTitle !== title)
      setStoryTitles(nextTitles)
      if (fullscreenStoryKey === title) {
        setFullscreenStoryKey(null)
      }
      if (activeStoryKey === title) {
        setActiveStoryKey(nextTitles[0] ?? null)
      }
      if (editorState?.mode === 'edit' && editorState.originalTitle === title) {
        setEditorState(null)
      }
    })
  }

  const startNewDocument = () => {
    const title = suggestUntitledTitle(documents, t)
    startTransition(() => {
      setEditorState({
        contentType: DEFAULT_CONTENT_TYPE,
        mode: 'new',
        originalTitle: null,
        title,
        text: createInitialDraftBody(title, t),
      })
      setActiveStoryKey(NEW_STORY_KEY)
    })
  }

  const startEditingDocument = (document: LiteWikiDocument) => {
    startTransition(() => {
      setEditorState({
        contentType: document.contentType,
        mode: 'edit',
        originalTitle: document.title,
        title: document.title,
        text: document.text,
      })
      setActiveStoryKey(document.title)
    })
  }

  const cancelEditing = () => {
    startTransition(() => {
      const fallbackTitle = editorState?.mode === 'edit' ? editorState.originalTitle : storyTitles[0] ?? null
      setEditorState(null)
      setActiveStoryKey(fallbackTitle)
    })
  }

  const saveEditor = () => {
    if (!editorState) return

    const title = normalizeTitle(editorState.title)
    if (title === '') return

    const now = new Date().toISOString()
    const nextTitle = editorState.mode === 'edit'
      ? ensureUniqueTitle(title, documents, editorState.originalTitle)
      : ensureUniqueTitle(title, documents)
    const contentType = editorState.contentType
    const text = editorState.text.trimEnd()

    startTransition(() => {
      if (editorState.mode === 'new') {
        const nextDocument: LiteWikiDocument = {
          contentType,
          title: nextTitle,
          text,
          createdAt: now,
          updatedAt: now,
        }

        setDocuments((currentDocuments) => [nextDocument, ...currentDocuments])
        setStoryTitles((currentTitles) => [nextTitle, ...currentTitles.filter((storyTitle) => storyTitle !== nextTitle)])
        setActiveStoryKey(nextTitle)
        setEditorState(null)
        return
      }

      setDocuments((currentDocuments) => currentDocuments.map((document) => {
        if (document.title !== editorState.originalTitle) return document
        return {
          ...document,
          contentType,
          title: nextTitle,
          text,
          updatedAt: now,
        }
      }))
      setStoryTitles((currentTitles) => currentTitles.map((storyTitle) => (
        storyTitle === editorState.originalTitle ? nextTitle : storyTitle
      )))
      setActiveStoryKey(nextTitle)
      setEditorState(null)
    })
  }

  const deleteDocument = (document: LiteWikiDocument) => {
    if (!window.confirm(t('confirmDeleteEntry', {title: document.title}))) return

    startTransition(() => {
      setDocuments((currentDocuments) => currentDocuments.filter((entry) => entry.title !== document.title))
      setStoryTitles((currentTitles) => currentTitles.filter((storyTitle) => storyTitle !== document.title))
      if (fullscreenStoryKey === document.title) {
        setFullscreenStoryKey(null)
      }
      if (activeStoryKey === document.title) {
        const fallbackTitle = storyTitles.find((storyTitle) => storyTitle !== document.title)
          ?? null
        setActiveStoryKey(fallbackTitle)
      }
      if (editorState?.mode === 'edit' && editorState.originalTitle === document.title) {
        setEditorState(null)
      }
    })
  }

  const handleLanguageChange = (nextLanguage: SupportedLanguage) => {
    void i18n.changeLanguage(normalizeAppLanguage(nextLanguage))
  }

  const handleQueryChange = (nextValue: string) => {
    startTransition(() => {
      setQuery(nextValue)
    })
  }

  return (
    <main className="wiki-shell">
      <WorkspaceHeader
        currentWorkspaceTitle={currentWorkspaceTitle}
        documentCount={documents.length}
        filteredDocumentCount={filteredDocuments.length}
        language={language}
        query={query}
        siteTitle={site.title}
        themeMode={themeMode}
        t={t}
        workspaceViewMode={workspaceViewMode}
        onCreateDocument={startNewDocument}
        onLanguageChange={handleLanguageChange}
        onQueryClear={() => handleQueryChange('')}
        onQueryChange={handleQueryChange}
        onThemeModeChange={setThemeMode}
        onWorkspaceViewModeChange={setWorkspaceViewMode}
      />

      <aside className="wiki-sidebar">

        <section className="sidebar-group">
          <div className="section-header section-header-sidebar">
            <h2>{t('recentUpdates')}</h2>
            <span>{recentDocuments.length}</span>
          </div>
          <div className="nav-list">
            {recentDocuments.map((document) => (
              <button
                key={document.title}
                type="button"
                className="nav-item"
                data-active={activeStoryKey === document.title ? 'true' : 'false'}
                onClick={() => openDocument(document.title)}
              >
                <span className="nav-item-icon">{getDocumentIcon(document)}</span>
                <span className="nav-item-copy">
                  <strong>{document.title}</strong>
                  <span>{formatDate(document.updatedAt, language)}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="sidebar-group sidebar-group-scroll">
          <div className="section-header section-header-sidebar">
            <h2>{t('allEntries')}</h2>
            <span>{filteredDocuments.length}</span>
          </div>
          <div className="nav-list">
            {filteredDocuments.length === 0 ? (
              <p className="empty-copy">{t('noMatchedDocuments')}</p>
            ) : (
              filteredDocuments.map((document) => (
                <button
                  key={document.title}
                  type="button"
                  className="nav-item"
                  data-active={activeStoryKey === document.title ? 'true' : 'false'}
                  onClick={() => openDocument(document.title)}
                >
                  <span className="nav-item-icon">{getDocumentIcon(document)}</span>
                  <span className="nav-item-copy">
                    <strong>{document.title}</strong>
                    <span>{document.system
                      ? `${getContentTypeLabel(t, document.contentType)} · ${t('systemDocument')}`
                      : `${getContentTypeLabel(t, document.contentType)} · ${t('characterCount', {count: countCharacters(document.text)})}`}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </section>
      </aside>

      <section className="wiki-main">
        {isTabbedView && storyTabItems.length > 0 ? (
          <div className="story-tabs" role="tablist" aria-label={t('storyRiver')}>
            {storyTabItems.map((item) => (
              <div
                key={item.key}
                className="story-tab"
                data-active={activeStoryKey === item.key ? 'true' : 'false'}
                data-dirty={item.dirty ? 'true' : 'false'}
              >
                <button
                  type="button"
                  className="story-tab-trigger"
                  role="tab"
                  aria-selected={activeStoryKey === item.key}
                  onClick={() => setActiveStoryKey(item.key)}
                >
                  <span className="story-tab-icon">{item.system ? 'S' : getMonogram(item.title).slice(0, 1)}</span>
                  <span className="story-tab-copy">
                    <strong>{item.title}</strong>
                    <span>{item.subtitle}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="story-tab-close"
                  aria-label={t('close')}
                  onClick={(event) => {
                    event.stopPropagation()
                    if (item.key === NEW_STORY_KEY) {
                      cancelEditing()
                      return
                    }
                    closeDocument(item.key)
                  }}
                >
                  x
                </button>
              </div>
            ))}
          </div>
        ) : null}

        <div className="story-river" data-view-mode={workspaceViewMode}>
          {workspaceViewMode === 'stacked' ? (
            <>
              {editorState?.mode === 'new' ? (
                <EditorCard
                  draft={editorState}
                  isFullscreen={false}
                  knownTitles={knownTitles}
                  onChange={setEditorState}
                  onCancel={cancelEditing}
                  openDocument={openDocument}
                  onToggleFullscreen={() => setFullscreenStoryKey(NEW_STORY_KEY)}
                  resolvedTheme={resolvedTheme}
                  onSave={saveEditor}
                />
              ) : null}

              {storyDocuments.map((document) => (
                editorState?.mode === 'edit' && editorState.originalTitle === document.title ? (
                  <EditorCard
                    key={document.title}
                    draft={editorState}
                    isFullscreen={false}
                    knownTitles={knownTitles}
                    onChange={setEditorState}
                    onCancel={cancelEditing}
                    onDelete={() => deleteDocument(document)}
                    openDocument={openDocument}
                    onToggleFullscreen={() => setFullscreenStoryKey(document.title)}
                    resolvedTheme={resolvedTheme}
                    onSave={saveEditor}
                  />
                ) : (
                  <DocumentCard
                    key={document.title}
                    active={activeStoryKey === document.title}
                    document={document}
                    isFullscreen={false}
                    knownTitles={knownTitles}
                    onClose={() => closeDocument(document.title)}
                    onDelete={() => deleteDocument(document)}
                    onEdit={() => startEditingDocument(document)}
                    onSelect={() => setActiveStoryKey(document.title)}
                    onToggleFullscreen={() => setFullscreenStoryKey(document.title)}
                    openDocument={openDocument}
                  />
                )
              ))}

            </>
          ) : (
            <>
              {activeStoryKey === NEW_STORY_KEY && editorState?.mode === 'new' ? (
                <EditorCard
                  draft={editorState}
                  isFullscreen={false}
                  knownTitles={knownTitles}
                  onChange={setEditorState}
                  onCancel={cancelEditing}
                  openDocument={openDocument}
                  onToggleFullscreen={() => setFullscreenStoryKey(NEW_STORY_KEY)}
                  resolvedTheme={resolvedTheme}
                  onSave={saveEditor}
                />
              ) : null}

              {activeStoryKey !== NEW_STORY_KEY && activeDocument ? (
                editorState?.mode === 'edit' && editorState.originalTitle === activeDocument.title ? (
                  <EditorCard
                    draft={editorState}
                    isFullscreen={false}
                    knownTitles={knownTitles}
                    onChange={setEditorState}
                    onCancel={cancelEditing}
                    onDelete={() => deleteDocument(activeDocument)}
                    openDocument={openDocument}
                    onToggleFullscreen={() => setFullscreenStoryKey(activeDocument.title)}
                    resolvedTheme={resolvedTheme}
                    onSave={saveEditor}
                  />
                ) : (
                  <DocumentCard
                    active={true}
                    document={activeDocument}
                    isFullscreen={false}
                    knownTitles={knownTitles}
                    onClose={() => closeDocument(activeDocument.title)}
                    onDelete={() => deleteDocument(activeDocument)}
                    onEdit={() => startEditingDocument(activeDocument)}
                    onToggleFullscreen={() => setFullscreenStoryKey(activeDocument.title)}
                    openDocument={openDocument}
                  />
                )
              ) : null}

            </>
          )}
        </div>
      </section>

      {fullscreenStoryKey ? (
        <div className="fullscreen-shell" role="dialog" aria-modal="true">
          <div className="fullscreen-backdrop" onClick={() => setFullscreenStoryKey(null)}/>
          <div className="fullscreen-canvas">
            {fullscreenStoryKey === NEW_STORY_KEY && editorState?.mode === 'new' ? (
              <EditorCard
                draft={editorState}
                isFullscreen={true}
                knownTitles={knownTitles}
                onChange={setEditorState}
                onCancel={cancelEditing}
                openDocument={openDocument}
                onToggleFullscreen={() => setFullscreenStoryKey(null)}
                resolvedTheme={resolvedTheme}
                onSave={saveEditor}
              />
            ) : null}

            {fullscreenStoryKey !== NEW_STORY_KEY ? (
              editorState?.mode === 'edit' && editorState.originalTitle === fullscreenStoryKey ? (
                <EditorCard
                  draft={editorState}
                  isFullscreen={true}
                  knownTitles={knownTitles}
                  onChange={setEditorState}
                  onCancel={cancelEditing}
                  onDelete={() => {
                    const targetDocument = documents.find((document) => document.title === fullscreenStoryKey)
                    if (targetDocument) deleteDocument(targetDocument)
                  }}
                  openDocument={openDocument}
                  onToggleFullscreen={() => setFullscreenStoryKey(null)}
                  resolvedTheme={resolvedTheme}
                  onSave={saveEditor}
                />
              ) : (
                (() => {
                  const fullscreenDocument = documents.find((document) => document.title === fullscreenStoryKey)
                  return fullscreenDocument ? (
                    <DocumentCard
                      active={true}
                      document={fullscreenDocument}
                      isFullscreen={true}
                      knownTitles={knownTitles}
                      onClose={() => closeDocument(fullscreenDocument.title)}
                      onDelete={() => deleteDocument(fullscreenDocument)}
                      onEdit={() => startEditingDocument(fullscreenDocument)}
                      onToggleFullscreen={() => setFullscreenStoryKey(null)}
                      openDocument={openDocument}
                    />
                  ) : null
                })()
              )
            ) : null}
          </div>
        </div>
      ) : null}
    </main>
  )
}

function WorkspaceHeader({
  currentWorkspaceTitle,
  documentCount,
  filteredDocumentCount,
  language,
  query,
  siteTitle,
  themeMode,
  t,
  workspaceViewMode,
  onCreateDocument,
  onLanguageChange,
  onQueryClear,
  onQueryChange,
  onThemeModeChange,
  onWorkspaceViewModeChange,
}: WorkspaceHeaderProps) {
  const languageOptions = SUPPORTED_LANGUAGES.map((languageOption) => ({
    value: languageOption,
    label: getLanguageLabel(t, languageOption),
  }))
  const themeModeOptions = THEME_MODES.map((themeModeOption) => ({
    value: themeModeOption,
    label: getThemeModeLabel(t, themeModeOption),
  }))
  const hasQuery = query.trim() !== ''
  const statusLabel = hasQuery
    ? `${filteredDocumentCount}/${documentCount}`
    : currentWorkspaceTitle ?? t('documentCount', {count: documentCount})

  return (
    <header className="workspace-header" data-view-mode={workspaceViewMode}>
      <div className="workspace-brand">
        <span className="workspace-brand-mark">{getMonogram(siteTitle)}</span>
        <div className="workspace-brand-copy">
          <strong>{t('appTitle', {defaultValue: siteTitle})}</strong>
        </div>
      </div>

      <div className="workspace-toolbar-search">
        <div className="workspace-search-shell">
          <span className="workspace-search-icon">/</span>
          <input
            value={query}
            onChange={(event) => {
              onQueryChange(event.target.value)
            }}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchEntries')}
          />
          {hasQuery ? (
            <button
              type="button"
              className="workspace-search-clear"
              aria-label={t('clearSearch')}
              onClick={onQueryClear}
            >
              ×
            </button>
          ) : null}
        </div>

      </div>

      <div className="workspace-toolbar-actions">
        <span className="workspace-summary-chip workspace-summary-chip-title">{statusLabel}</span>
        <button type="button" className="toolbar-button toolbar-button-primary workspace-create-button" onClick={onCreateDocument}>
          + {t('newEntry')}
        </button>
        <div className="view-switch" role="tablist" aria-label={t('workspaceViewLabel')}>
          <button
            type="button"
            className="view-switch-button"
            role="tab"
            aria-selected={workspaceViewMode === 'stacked'}
            data-active={workspaceViewMode === 'stacked' ? 'true' : 'false'}
            onClick={() => onWorkspaceViewModeChange('stacked')}
          >
            {t('workspaceViewStacked')}
          </button>
          <button
            type="button"
            className="view-switch-button"
            role="tab"
            aria-selected={workspaceViewMode === 'tabs'}
            data-active={workspaceViewMode === 'tabs' ? 'true' : 'false'}
            onClick={() => onWorkspaceViewModeChange('tabs')}
          >
            {t('workspaceViewTabs')}
          </button>
        </div>
        <details className="workspace-settings">
          <summary className="toolbar-button workspace-settings-trigger" aria-label={t('settingsLabel')}>···</summary>
          <div className="workspace-settings-panel">
            <HeaderSelectField
              className="workspace-select-field workspace-settings-field"
              label={t('languageLabel')}
              options={languageOptions}
              value={language}
              onChange={(value) => onLanguageChange(value as SupportedLanguage)}
            />
            <HeaderSelectField
              className="workspace-select-field workspace-settings-field"
              label={t('themeLabel')}
              options={themeModeOptions}
              value={themeMode}
              onChange={(value) => onThemeModeChange(value as ThemeMode)}
            />
          </div>
        </details>
      </div>
    </header>
  )
}

function HeaderSelectField({className, label, options, value, onChange}: HeaderSelectFieldProps) {
  return (
    <label className={className}>
      <span>{label}</span>
      <select
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

function EditorCard({draft, isFullscreen, knownTitles, onCancel, onChange, onDelete, openDocument, onToggleFullscreen, onSave, resolvedTheme}: {
  draft: EditorState
  isFullscreen: boolean
  knownTitles: Set<string>
  onCancel: () => void
  onChange: (state: EditorState | null) => void
  onDelete?: () => void
  openDocument: (title: string) => void
  onToggleFullscreen: () => void
  onSave: () => void
  resolvedTheme: ResolvedTheme
}) {
  const {t} = useTranslation()
  const deferredTitle = useDeferredValue(draft.title.trim())
  const deferredText = useDeferredValue(draft.text)

  return (
    <article className="entry-card entry-card-editor" data-active="true" data-fullscreen={isFullscreen ? 'true' : 'false'}>
      <header className="entry-header">
        <div className="entry-title-row">
          <span className="entry-avatar">{draft.mode === 'new' ? 'N' : 'E'}</span>
          <div className="entry-heading">
            <p className="entry-overline">{draft.mode === 'new' ? t('editorNewEntry') : t('editorEditEntry')}</p>
            <input
              className="entry-title-input"
              value={draft.title}
              onChange={(event) => onChange({...draft, title: event.target.value})}
              aria-label={t('titleLabel')}
              placeholder={t('titlePlaceholder')}
            />
            <div className="entry-meta">
              <span>{draft.mode === 'new' ? t('editorDraftSavedLocally') : t('editorOverwriteCurrentEntry')}</span>
              <span>{getContentTypeLabel(t, draft.contentType)}</span>
            </div>
          </div>
        </div>
        <div className="entry-tools">
          <button type="button" className="toolbar-button" onClick={onToggleFullscreen}>
            {isFullscreen ? t('exitFullscreen') : t('fullscreen')}
          </button>
        </div>
      </header>

      <div className="editor-grid">
        <div className="editor-fields-row">
          <label className="editor-field">
            <span>{t('contentTypeLabel')}</span>
            <select
              value={draft.contentType}
              onChange={(event) => onChange({...draft, contentType: event.target.value as LiteWikiContentType})}
            >
              {CONTENT_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {getContentTypeLabel(t, option.value)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="editor-workbench">
          <div className="editor-field editor-pane">
            <CodeEditor
              ariaLabel={t('entryEditorAriaLabel')}
              contentType={draft.contentType}
              minHeight={isFullscreen ? '100%' : undefined}
              onChange={(value) => onChange({...draft, text: value})}
              placeholder={getEditorPlaceholder(t, draft.contentType)}
              resolvedTheme={resolvedTheme}
              value={draft.text}
            />
          </div>

          <section className="editor-preview-pane">
            <div className="editor-preview-header">
              <span>{t('livePreview')}</span>
              <strong>{deferredTitle || t('untitledEntry')} · {getContentTypeLabel(t, draft.contentType)}</strong>
            </div>
            <div className="entry-body editor-preview-body">
              <DocumentRenderer
                document={{
                  contentType: draft.contentType,
                  title: deferredTitle || t('untitledEntry'),
                  text: deferredText,
                }}
                knownTitles={knownTitles}
                loadingLabel={getLoadingLabel(t, draft.contentType)}
                openDocument={openDocument}
              />
            </div>
          </section>
        </div>
      </div>

      <footer className="editor-actions">
        {onDelete ? (
          <button type="button" className="toolbar-button toolbar-button-danger" onClick={onDelete}>
            {t('delete')}
          </button>
        ) : <span className="editor-actions-spacer" />}
        <div className="editor-actions-group">
          <button type="button" className="toolbar-button" onClick={onCancel}>
            {t('cancel')}
          </button>
          <button type="button" className="toolbar-button toolbar-button-primary" onClick={onSave}>
            {t('save')}
          </button>
        </div>
      </footer>
    </article>
  )
}

function DocumentCard({
  active,
  document,
  isFullscreen,
  knownTitles,
  onClose,
  onDelete,
  onEdit,
  onSelect,
  onToggleFullscreen,
  openDocument,
}: {
  active: boolean
  document: LiteWikiDocument
  isFullscreen: boolean
  knownTitles: Set<string>
  onClose: () => void
  onDelete: () => void
  onEdit: () => void
  onSelect?: () => void
  onToggleFullscreen: () => void
  openDocument: (title: string) => void
}) {
  const {t} = useTranslation()
  return (
    <article
      className="entry-card"
      data-active={active ? 'true' : 'false'}
      data-fullscreen={isFullscreen ? 'true' : 'false'}
      onClick={onSelect}
    >
      <header className="entry-header">
        <div className="entry-title-row">
          <span className="entry-avatar">{getDocumentIcon(document)}</span>
          <div className="entry-heading">
            <p className="entry-overline">{document.system ? t('systemDocument') : t('regularDocument')}</p>
            <h3>{document.title}</h3>
            <div className="entry-meta">
              <span>{getContentTypeLabel(t, document.contentType)}</span>
              <span>{t('createdAt', {value: formatDate(document.createdAt, normalizeAppLanguage(i18n.resolvedLanguage ?? i18n.language))})}</span>
              <span>{t('updatedAt', {value: formatDate(document.updatedAt, normalizeAppLanguage(i18n.resolvedLanguage ?? i18n.language))})}</span>
            </div>
          </div>
        </div>
        <div className="entry-tools">
          <button
            type="button"
            className="toolbar-button"
            onClick={(event) => {
              event.stopPropagation()
              onEdit()
            }}
          >
            {t('edit')}
          </button>
          <button
            type="button"
            className="toolbar-button"
            onClick={(event) => {
              event.stopPropagation()
              onToggleFullscreen()
            }}
          >
            {isFullscreen ? t('exitFullscreen') : t('fullscreen')}
          </button>
          <button
            type="button"
            className="toolbar-button"
            onClick={(event) => {
              event.stopPropagation()
              onClose()
            }}
          >
            {t('close')}
          </button>
          <button
            type="button"
            className="toolbar-button toolbar-button-danger"
            onClick={(event) => {
              event.stopPropagation()
              onDelete()
            }}
          >
            {t('delete')}
          </button>
        </div>
      </header>

      <div className="entry-body">
        <DocumentRenderer document={document} knownTitles={knownTitles} openDocument={openDocument}/>
      </div>
    </article>
  )
}

function DocumentRenderer({document, knownTitles, loadingLabel, openDocument}: {
  document: Pick<LiteWikiDocument, 'contentType' | 'text' | 'title'>
  knownTitles: Set<string>
  loadingLabel?: string
  openDocument: (title: string) => void
}) {
  const {t} = useTranslation()
  if (document.text.trim() === '') {
    return <p className="empty-copy">{t('emptyEntry')}</p>
  }

  if (document.contentType === 'text/plain') {
    return <pre className="plain-document-view">{document.text}</pre>
  }

  if (document.contentType === 'text/html') {
    return <HtmlDocumentRenderer html={document.text} title={document.title}/>
  }

  return (
    <MdxRenderer
      format={document.contentType === 'text/markdown' ? 'md' : 'mdx'}
      source={document.text}
      knownTitles={knownTitles}
      loadingLabel={loadingLabel ?? getLoadingLabel(t, document.contentType)}
      openDocument={openDocument}
    />
  )
}

function HtmlDocumentRenderer({html, title}: {
  html: string
  title: string
}) {
  const titleId = useId()

  return (
    <iframe
      title={title || titleId}
      className="html-document-frame"
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={buildHtmlPreviewDocument(html, title)}
    />
  )
}

function buildHtmlPreviewDocument(html: string, title: string) {
  const escapedTitle = escapeHtml(title)

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>${escapedTitle}</title>
    <base target="_blank">
    <style>
      :root {
        color-scheme: light dark;
      }

      * {
        box-sizing: border-box;
      }

      html,
      body {
        margin: 0;
        padding: 0;
      }

      body {
        padding: 16px 18px;
        font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        line-height: 1.6;
        overflow-wrap: anywhere;
      }

      img,
      svg,
      video,
      canvas,
      iframe,
      table {
        max-width: 100%;
      }

      pre {
        white-space: pre-wrap;
      }
    </style>
  </head>
  <body>${html}</body>
</html>`
}

function loadDocuments(
  storageKey: string,
  legacyStorageKeys: string[],
  seeds: LiteWikiDocumentSeed[],
  components: LiteWikiComponent[],
): LiteWikiDocument[] {
  const storageKeys = [storageKey, ...legacyStorageKeys]

  for (const candidateKey of storageKeys) {
    const storedValue = window.localStorage.getItem(candidateKey)
    if (!storedValue) continue

    try {
      const parsedValue = JSON.parse(storedValue) as unknown
      if (Array.isArray(parsedValue)) {
        const documents = parsedValue.map(normalizeDocument).filter((document): document is LiteWikiDocument => document !== null)
        if (parsedValue.length === 0 || documents.length > 0) return documents
      }
    } catch (error) {
      console.warn(i18n.t('readLocalDraftsFailed', {key: candidateKey}), error)
    }
  }

  return buildSeedDocuments(seeds, components)
}

function loadWorkspaceViewMode(storageKey: string): WorkspaceViewMode {
  const stored = window.localStorage.getItem(getWorkspaceViewStorageKey(storageKey))
  return stored === 'stacked' || stored === 'tabs' ? stored : 'tabs'
}

function getWorkspaceViewStorageKey(storageKey: string): string {
  return `${storageKey}:workspace-view`
}

function buildSeedDocuments(seeds: LiteWikiDocumentSeed[], components: LiteWikiComponent[]): LiteWikiDocument[] {
  const componentLines = components.map((component) => `- \`${component.path}\` (${component.type})`)
  return [
    ...seeds.map((seed) => ({
      ...seed,
      contentType: normalizeContentType(seed.contentType),
    })),
    {
      contentType: 'text/markdown',
      title: i18n.t('runtimeIndexTitle'),
      createdAt: '2026-05-19T00:00:00.000Z',
      updatedAt: '2026-05-19T00:00:00.000Z',
      system: true,
      text: [
        i18n.t('runtimeIndexHeading'),
        '',
        i18n.t('runtimeIndexSummary', {count: components.length}),
        '',
        i18n.t('runtimeIndexComponentList'),
        '',
        ...componentLines,
      ].join('\n'),
    },
  ]
}

function createInitialWorkspace(
  storageKey: string,
  legacyStorageKeys: string[],
  seeds: LiteWikiDocumentSeed[],
  components: LiteWikiComponent[],
): InitialWorkspaceState {
  const documents = loadDocuments(storageKey, legacyStorageKeys, seeds, components)
  const storyTitles = getInitialStoryTitles(documents)

  return {
    activeStoryKey: storyTitles[0] ?? documents[0]?.title ?? null,
    documents,
    storyTitles,
  }
}

function getInitialStoryTitles(documents: LiteWikiDocument[]): string[] {
  return documents.slice(0, 2).map((document) => document.title)
}

function suggestUntitledTitle(documents: LiteWikiDocument[], t: TFunction): string {
  return ensureUniqueTitle(t('newEntryTitleBase'), documents)
}

function ensureUniqueTitle(title: string, documents: LiteWikiDocument[], originalTitle?: string | null): string {
  if (title === originalTitle) return title

  const knownTitles = new Set(documents.map((document) => document.title))
  if (!knownTitles.has(title)) return title

  let index = 2
  let nextTitle = `${title} ${index}`
  while (knownTitles.has(nextTitle) && nextTitle !== originalTitle) {
    index += 1
    nextTitle = `${title} ${index}`
  }
  return nextTitle
}

function normalizeTitle(title: string): string {
  return title.trim()
}

function formatDate(value: string, language: SupportedLanguage): string {
  return new Intl.DateTimeFormat(getDateLocale(language), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}

function countCharacters(text: string): number {
  return [...text].length
}

function getMonogram(title: string): string {
  const trimmedTitle = title.trim()
  if (trimmedTitle === '') return 'TW'
  return [...trimmedTitle].slice(0, 2).join('').toUpperCase()
}

function getDocumentIcon(document: Pick<LiteWikiDocument, 'system' | 'title'>): string {
  if (document.system) return 'S'
  return getMonogram(document.title).slice(0, 1)
}

function normalizeDocument(value: unknown): LiteWikiDocument | null {
  if (!value || typeof value !== 'object') return null

  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.title !== 'string'
    || typeof candidate.text !== 'string'
    || typeof candidate.createdAt !== 'string'
    || typeof candidate.updatedAt !== 'string'
  ) {
    return null
  }

  return {
    contentType: normalizeContentType(candidate.contentType),
    createdAt: candidate.createdAt,
    ...(typeof candidate.system === 'boolean' ? {system: candidate.system} : {}),
    text: candidate.text,
    title: candidate.title,
    updatedAt: candidate.updatedAt,
  }
}

function areSameTitles(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false
  return left.every((title, index) => title === right[index])
}

function normalizeContentType(value: unknown): LiteWikiContentType {
  return CONTENT_TYPE_OPTIONS.some((option) => option.value === value)
    ? value as LiteWikiContentType
    : DEFAULT_CONTENT_TYPE
}

function getContentTypeLabel(
  t: TFunction,
  contentType: LiteWikiContentType,
): string {
  if (contentType === 'text/plain') return t('contentTypePlain')
  if (contentType === 'text/html') return t('contentTypeHtml')
  if (contentType === 'text/markdown') return t('contentTypeMarkdown')
  return t('contentTypeMdx')
}

function getEditorPlaceholder(
  t: TFunction,
  contentType: LiteWikiContentType,
): string {
  if (contentType === 'text/plain') return t('editorPlaceholderPlain')
  if (contentType === 'text/html') return t('editorPlaceholderHtml')
  if (contentType === 'text/markdown') return t('editorPlaceholderMarkdown')
  return t('editorPlaceholderMdx')
}

function getLoadingLabel(
  t: TFunction,
  contentType: LiteWikiContentType,
): string {
  if (contentType === 'text/markdown') return t('loadingMarkdownPreview')
  if (contentType === 'text/mdx') return t('loadingMdxPreview')
  return t('loadingPreview')
}

function getLanguageLabel(t: TFunction, language: SupportedLanguage): string {
  return language === 'zh-CN' ? t('languageOptionZhCN') : t('languageOptionEn')
}

function getThemeModeLabel(t: TFunction, themeMode: ThemeMode): string {
  if (themeMode === 'light') return t('themeOptionLight')
  if (themeMode === 'dark') return t('themeOptionDark')
  return t('themeOptionSystem')
}

function createInitialDraftBody(title: string, t: TFunction): string {
  return t('initialDraftBody', {title})
}

function normalizeAppLanguage(language: string): SupportedLanguage {
  return normalizeLanguage(language)
}

function getSortLocale(language: SupportedLanguage): string {
  return language === 'zh-CN' ? 'zh-Hans-CN' : 'en'
}

function getDateLocale(language: SupportedLanguage): string {
  return language === 'zh-CN' ? 'zh-CN' : 'en-US'
}

const CONTENT_TYPE_OPTIONS: Array<{value: LiteWikiContentType}> = [
  {value: 'text/mdx'},
  {value: 'text/markdown'},
  {value: 'text/html'},
  {value: 'text/plain'},
]
