import {startTransition, useDeferredValue, useEffect, useRef, useState} from 'react'
import {useTranslation} from 'react-i18next'
import {adoptStyleSheet} from '../../core/style-registry.ts'
import {applyThemeMode, loadStoredThemeMode, type ResolvedTheme, resolveThemeMode, THEME_MEDIA_QUERY, THEME_STORAGE_KEY, type ThemeMode} from '../../core/theme.ts'
import {DocumentCard} from './components/DocumentCard.tsx'
import {EditorCard} from './components/EditorCard.tsx'
import {WorkspaceHeader} from './components/WorkspaceHeader.tsx'
import {countCharacters, createInitialDraftBody, DEFAULT_CONTENT_TYPE, getContentTypeLabel, getDocumentIcon, getMonogram, normalizeTitle} from './lib/wiki-content.ts'
import {formatDate, getSortLocale, normalizeAppLanguage} from './lib/wiki-format.ts'
import {areSameTitles, createInitialWorkspace, ensureUniqueTitle, getWorkspaceViewStorageKey, loadWorkspaceViewMode, suggestUntitledTitle} from './lib/wiki-storage.ts'
import type {EditorState, InitialWorkspaceState, LiteWikiDocument, StoryTabItem, WikiAppProps, WorkspaceViewMode} from './types.ts'
import wikiAppStyles from './WikiApp.css' with {type: 'css'}

const NEW_STORY_KEY = '__new_entry__'
adoptStyleSheet(wikiAppStyles, 'components')

export function WikiApp({components, seeds, site}: WikiAppProps) {
  const {t, i18n} = useTranslation()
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

  const handleLanguageChange = (nextLanguage: string) => {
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
        workspaceViewMode={workspaceViewMode}
        onCreateDocument={startNewDocument}
        onLanguageChange={handleLanguageChange}
        onQueryClear={() => handleQueryChange('')}
        onQueryChange={handleQueryChange}
        onThemeModeChange={setThemeMode}
        onWorkspaceViewModeChange={setWorkspaceViewMode}
      />

      <div className="wiki-layout">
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
            {editorState ? (
              <EditorCard
                draft={editorState}
                isFullscreen={false}
                knownTitles={knownTitles}
                onCancel={cancelEditing}
                onChange={setEditorState}
                onDelete={editorState.mode === 'edit' && activeDocument ? () => deleteDocument(activeDocument) : undefined}
                openDocument={openDocument}
                onToggleFullscreen={() => setFullscreenStoryKey(NEW_STORY_KEY)}
                onSave={saveEditor}
                resolvedTheme={resolvedTheme}
              />
            ) : null}

            {(isTabbedView
              ? storyDocuments.filter((document) => document.title === activeStoryKey)
              : storyDocuments
            ).map((document) => (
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
            ))}
          </div>
        </section>
      </div>

      {fullscreenStoryKey ? (
        <div className="fullscreen-canvas">
          <div className="fullscreen-shell">
            {fullscreenStoryKey === NEW_STORY_KEY ? (
              editorState ? (
                <EditorCard
                  draft={editorState}
                  isFullscreen={true}
                  knownTitles={knownTitles}
                  onCancel={cancelEditing}
                  onChange={setEditorState}
                  onDelete={editorState.mode === 'edit' && activeDocument ? () => deleteDocument(activeDocument) : undefined}
                  openDocument={openDocument}
                  onToggleFullscreen={() => setFullscreenStoryKey(null)}
                  onSave={saveEditor}
                  resolvedTheme={resolvedTheme}
                />
              ) : null
            ) : (
              (() => {
                const fullscreenDocument = documents.find((document) => document.title === fullscreenStoryKey) ?? null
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
            )}
          </div>
        </div>
      ) : null}
    </main>
  )
}
