import type {LiteWikiComponent} from '#lite-wiki/runtime'
import type {TFunction} from 'i18next'
import {startTransition, useDeferredValue, useEffect, useState} from 'react'
import {useTranslation} from 'react-i18next'
import {CodeEditor} from './core/code-editor.tsx'
import i18n, {normalizeLanguage, SUPPORTED_LANGUAGES, type SupportedLanguage} from './core/i18n.ts'
import {MdxRenderer} from './core/mdx-renderer.tsx'

const NEW_STORY_KEY = '__new_entry__'
const DEFAULT_CONTENT_TYPE = 'text/mdx'

type LiteWikiContentType = 'text/html' | 'text/markdown' | 'text/mdx' | 'text/plain'

type SiteConfig = {
  legacyStorageKeys?: string[]
  title: string
  mode: string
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

export function App({components, seeds, site}: {
  components: LiteWikiComponent[]
  seeds: LiteWikiDocumentSeed[]
  site: SiteConfig
}) {
  const {t} = useTranslation()
  const legacyStorageKeys = site.legacyStorageKeys ?? []
  const [documents, setDocuments] = useState<LiteWikiDocument[]>(() => loadDocuments(site.storageKey, legacyStorageKeys, seeds, components))
  const [query, setQuery] = useState('')
  const [storyTitles, setStoryTitles] = useState<string[]>(() => {
    const initialDocuments = loadDocuments(site.storageKey, legacyStorageKeys, seeds, components)
    return getInitialStoryTitles(initialDocuments)
  })
  const [activeStoryKey, setActiveStoryKey] = useState<string | null>(() => {
    const initialDocuments = loadDocuments(site.storageKey, legacyStorageKeys, seeds, components)
    return getInitialStoryTitles(initialDocuments)[0] ?? initialDocuments[0]?.title ?? null
  })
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
    window.localStorage.setItem(site.storageKey, JSON.stringify(documents))
  }, [documents, site.storageKey])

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
        setActiveStoryKey(nextTitles[0] ?? documents.find((document) => document.title !== title)?.title ?? null)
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
          ?? documents.find((entry) => entry.title !== document.title)?.title
          ?? null
        setActiveStoryKey(fallbackTitle)
      }
      if (editorState?.mode === 'edit' && editorState.originalTitle === document.title) {
        setEditorState(null)
      }
    })
  }

  return (
    <main className="wiki-shell">
      <aside className="wiki-sidebar">
        <section className="brand-panel">
          <span className="brand-mark">LW</span>
          <div className="brand-copy">
            <h1>{t('appTitle', {defaultValue: site.title})}</h1>
            <p>{t('brandDescription')}</p>
            <label className="editor-field">
              <span>{t('languageLabel')}</span>
              <select
                value={language}
                onChange={(event) => {
                  void i18n.changeLanguage(normalizeAppLanguage(event.target.value))
                }}
              >
                {SUPPORTED_LANGUAGES.map((languageOption) => (
                  <option key={languageOption} value={languageOption}>
                    {getLanguageLabel(t, languageOption)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>

        <section className="sidebar-panel">
          <div className="sidebar-actions">
            <button type="button" className="toolbar-button toolbar-button-primary" onClick={startNewDocument}>
              {t('newEntry')}
            </button>
            <span className="sidebar-badge">{t('documentCount', {count: documents.length})}</span>
          </div>

          <label className="search-field">
            <span>{t('searchEntries')}</span>
            <input
              value={query}
              onChange={(event) => {
                const nextValue = event.target.value
                startTransition(() => {
                  setQuery(nextValue)
                })
              }}
              placeholder={t('searchPlaceholder')}
            />
          </label>
        </section>

        <section className="sidebar-panel">
          <div className="section-header">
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
                <strong>{document.title}</strong>
                <span>{formatDate(document.updatedAt, language)}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="sidebar-panel sidebar-panel-grow">
          <div className="section-header">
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
                  <strong>{document.title}</strong>
                  <span>{document.system
                    ? `${getContentTypeLabel(t, document.contentType)} · ${t('systemDocument')}`
                    : `${getContentTypeLabel(t, document.contentType)} · ${t('characterCount', {count: countCharacters(document.text)})}`}</span>
                </button>
              ))
            )}
          </div>
        </section>
      </aside>

      <section className="wiki-main">
        <header className="workspace-header">
          <div>
            <p className="workspace-eyebrow">{t('storyRiver')}</p>
            <h2>{activeStoryKey === NEW_STORY_KEY ? t('newEntry') : activeDocument?.title ?? t('documentSystem')}</h2>
          </div>
          <div className="workspace-meta">
            <span>{t('openEntryCount', {count: storyDocuments.length})}</span>
            <span>{getModeLabel(t, site.mode)}</span>
            <span>{t('componentCount', {count: components.length})}</span>
          </div>
        </header>

        <div className="story-river">
          {editorState?.mode === 'new' ? (
            <EditorCard
              key={NEW_STORY_KEY}
              draft={editorState}
              isFullscreen={false}
              knownTitles={knownTitles}
              onChange={setEditorState}
              onCancel={cancelEditing}
              openDocument={openDocument}
              onToggleFullscreen={() => setFullscreenStoryKey(NEW_STORY_KEY)}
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

          {storyDocuments.length === 0 && editorState?.mode !== 'new' ? (
            <article className="entry-card entry-card-empty">
              <h3>{t('noOpenEntriesTitle')}</h3>
              <p>{t('noOpenEntriesDescription')}</p>
            </article>
          ) : null}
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

function EditorCard({draft, isFullscreen, knownTitles, onCancel, onChange, onDelete, openDocument, onToggleFullscreen, onSave}: {
  draft: EditorState
  isFullscreen: boolean
  knownTitles: Set<string>
  onCancel: () => void
  onChange: (state: EditorState | null) => void
  onDelete?: () => void
  openDocument: (title: string) => void
  onToggleFullscreen: () => void
  onSave: () => void
}) {
  const {t} = useTranslation()
  const deferredTitle = useDeferredValue(draft.title.trim())
  const deferredText = useDeferredValue(draft.text)

  return (
    <article className="entry-card entry-card-editor" data-active="true" data-fullscreen={isFullscreen ? 'true' : 'false'}>
      <header className="entry-header">
        <div className="entry-title-row">
          <span className="entry-avatar">{draft.mode === 'new' ? '+' : 'E'}</span>
          <div>
            <h3>{draft.mode === 'new' ? t('editorNewEntry') : t('editorEditEntry')}</h3>
            <div className="entry-meta">
              <span>{draft.mode === 'new' ? t('editorDraftSavedLocally') : t('editorOverwriteCurrentEntry')}</span>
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
            <span>{t('titleLabel')}</span>
            <input
              value={draft.title}
              onChange={(event) => onChange({...draft, title: event.target.value})}
              placeholder={t('titlePlaceholder')}
            />
          </label>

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
            <span>{getEditorLabel(t, draft.contentType)}</span>
            <CodeEditor
              ariaLabel={t('entryEditorAriaLabel')}
              contentType={draft.contentType}
              minHeight={isFullscreen ? 'calc(100vh - 340px)' : undefined}
              onChange={(value) => onChange({...draft, text: value})}
              placeholder={getEditorPlaceholder(t, draft.contentType)}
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
        ) : <span />}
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
          <span className="entry-avatar">{getMonogram(document.title)}</span>
          <div>
            <h3>{document.title}</h3>
            <div className="entry-meta">
              <span>{document.system ? t('systemDocument') : t('regularDocument')}</span>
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
    return <div className="html-document-view" dangerouslySetInnerHTML={{__html: document.text}}/>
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
        if (documents.length > 0) return documents
      }
    } catch (error) {
      console.warn(i18n.t('readLocalDraftsFailed', {key: candidateKey}), error)
    }
  }

  return buildSeedDocuments(seeds, components)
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

function isDocument(value: unknown): value is LiteWikiDocument {
  return normalizeDocument(value) !== null
}

function areSameTitles(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false
  return left.every((title, index) => title === right[index])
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

function getEditorLabel(
  t: TFunction,
  contentType: LiteWikiContentType,
): string {
  if (contentType === 'text/plain') return t('editorSourceLabelPlain')
  if (contentType === 'text/html') return t('editorSourceLabelHtml')
  if (contentType === 'text/markdown') return t('editorSourceLabelMarkdown')
  return t('editorSourceLabelMdx')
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

function getModeLabel(t: TFunction, mode: string): string {
  if (mode === 'single-html-local-drafts') return t('modeSingleHtmlLocalDrafts')
  return mode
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
