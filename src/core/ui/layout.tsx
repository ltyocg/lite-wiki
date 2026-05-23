import {CodeEditor} from '$:/core/code-editor.tsx'
import {adoptStyleSheet} from '$:/core/style-registry.ts'
import {DocumentRenderer} from '$:/features/wiki/components/DocumentRenderer.tsx'
import {
  CONTENT_TYPE_OPTIONS,
  countCharacters,
  createInitialDraftBody,
  DEFAULT_CONTENT_TYPE,
  getContentTypeLabel,
  getEditorPlaceholder,
  getMonogram,
  normalizeTitle
} from '$:/features/wiki/lib/wiki-content.ts'
import {createInitialWorkspace, ensureUniqueTitle, suggestUntitledTitle} from '$:/features/wiki/lib/wiki-storage.ts'
import type {EditorState, LiteWikiDocument, WorkspaceAppProps} from '$:/features/wiki/types.ts'
import {startTransition, useDeferredValue, useEffect, useMemo, useRef, useState} from 'react'
import {useTranslation} from 'react-i18next'
import stylesheet from './layout.css' with {type: 'css'}

const THEME_MEDIA_QUERY = '(prefers-color-scheme: dark)'

adoptStyleSheet(stylesheet, 'components')

export default function RootLayout({components, seeds, site}: WorkspaceAppProps) {
  const {t} = useTranslation()
  const initialWorkspaceRef = useRef<ReturnType<typeof createInitialWorkspace> | null>(null)

  if (initialWorkspaceRef.current === null) {
    initialWorkspaceRef.current = createInitialWorkspace(
      site.storageKey,
      seeds,
      components,
    )
  }

  const initialWorkspace = initialWorkspaceRef.current
  const [documents, setDocuments] = useState<LiteWikiDocument[]>(initialWorkspace.documents)
  const [query, setQuery] = useState('')
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(() => readResolvedTheme())
  const [editorState, setEditorState] = useState<EditorState>(() => {
    const initialDocument = initialWorkspace.documents.find((document) => document.title === initialWorkspace.activeStoryKey)
      ?? initialWorkspace.documents[0]

    return initialDocument
      ? toEditorState(initialDocument)
      : createNewEditorState(suggestUntitledTitle([], t), t)
  })

  const deferredQuery = useDeferredValue(query.trim().toLowerCase())
  const baseDocument = editorState.mode === 'edit'
    ? documents.find((document) => document.title === editorState.originalTitle) ?? null
    : null
  const knownTitles = useMemo(() => new Set(documents.map((document) => document.title)), [documents])
  const filteredDocuments = useMemo(() => {
    const sortedDocuments = [...documents].sort((left, right) => left.title.localeCompare(right.title, 'zh-Hans-CN'))
    return sortedDocuments.filter((document) => {
      if (deferredQuery === '') return true
      const haystack = `${document.title}\n${document.text}`.toLowerCase()
      return haystack.includes(deferredQuery)
    })
  }, [deferredQuery, documents])
  const dirty = editorState.mode === 'new'
    ? normalizeTitle(editorState.title) !== ''
      || editorState.text.trim() !== ''
    : normalizeTitle(editorState.title) !== normalizeTitle(baseDocument?.title ?? '')
      || editorState.contentType !== (baseDocument?.contentType ?? DEFAULT_CONTENT_TYPE)
      || editorState.text !== (baseDocument?.text ?? '')

  useEffect(() => {
    const mediaQuery = window.matchMedia(THEME_MEDIA_QUERY)
    const handleChange = () => {
      setResolvedTheme(mediaQuery.matches ? 'dark' : 'light')
    }

    handleChange()
    mediaQuery.addEventListener('change', handleChange)
    return () => {
      mediaQuery.removeEventListener('change', handleChange)
    }
  }, [])

  useEffect(() => {
    document.documentElement.dataset.themeResolved = resolvedTheme
    document.documentElement.style.colorScheme = resolvedTheme
  }, [resolvedTheme])

  useEffect(() => {
    window.localStorage.setItem(site.storageKey, JSON.stringify(documents))
  }, [documents, site.storageKey])

  useEffect(() => {
    if (editorState.mode === 'edit' && !documents.some((document) => document.title === editorState.originalTitle)) {
      const fallbackDocument = documents[0] ?? null
      setEditorState(fallbackDocument ? toEditorState(fallbackDocument) : createNewEditorState(suggestUntitledTitle(documents, t), t))
    }
  }, [documents, editorState, t])

  const previewDocument = {
    contentType: editorState.contentType,
    title: normalizeTitle(editorState.title) || t('untitledEntry'),
    text: editorState.text,
  }

  const openDocument = (title: string) => {
    const targetDocument = documents.find((document) => document.title === title) ?? null
    if (!targetDocument) return
    if (!confirmDiscardWhenDirty(dirty, t)) return

    startTransition(() => {
      setEditorState(toEditorState(targetDocument))
    })
  }

  const startNewDocument = () => {
    if (!confirmDiscardWhenDirty(dirty, t)) return

    startTransition(() => {
      setEditorState(createNewEditorState(suggestUntitledTitle(documents, t), t))
    })
  }

  const saveEditor = () => {
    const title = normalizeTitle(editorState.title)
    if (title === '') return

    const now = new Date().toISOString()
    const nextTitle = editorState.mode === 'edit'
      ? ensureUniqueTitle(title, documents, editorState.originalTitle)
      : ensureUniqueTitle(title, documents)
    const nextDocument: LiteWikiDocument = {
      contentType: editorState.contentType,
      title: nextTitle,
      text: editorState.text.trimEnd(),
      createdAt: baseDocument?.createdAt ?? now,
      updatedAt: now,
      ...(baseDocument?.system ? {system: true} : {}),
    }

    startTransition(() => {
      if (editorState.mode === 'new') {
        setDocuments((currentDocuments) => [nextDocument, ...currentDocuments])
        setEditorState(toEditorState(nextDocument))
        return
      }

      setDocuments((currentDocuments) => currentDocuments.map((document) => (
        document.title === editorState.originalTitle ? nextDocument : document
      )))
      setEditorState(toEditorState(nextDocument))
    })
  }

  const deleteCurrentDocument = () => {
    if (!baseDocument) return
    if (!window.confirm(t('confirmDeleteEntry', {title: baseDocument.title}))) return

    startTransition(() => {
      const nextDocuments = documents.filter((document) => document.title !== baseDocument.title)
      setDocuments(nextDocuments)
      setEditorState(nextDocuments[0] ? toEditorState(nextDocuments[0]) : createNewEditorState(suggestUntitledTitle(nextDocuments, t), t))
    })
  }

  return (
    <main className="lw-layout">
      <aside className="lw-sidebar">
        <header className="lw-sidebar__header">
          <div>
            <p className="lw-eyebrow">{t('workspaceProjectLabel')}</p>
            <h1>{site.title}</h1>
          </div>
          <button type="button" className="lw-button lw-button-primary" onClick={startNewDocument}>
            {t('newEntry')}
          </button>
        </header>

        <label className="lw-search">
          <span className="lw-search__label">{t('searchEntries')}</span>
          <input
            type="search"
            value={query}
            placeholder={t('searchPlaceholder')}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>

        <nav className="lw-document-list" aria-label={t('allEntries')}>
          {filteredDocuments.length === 0 ? (
            <p className="empty-copy">{t('noMatchedDocuments')}</p>
          ) : (
            filteredDocuments.map((document) => {
              const isActive = editorState.mode === 'edit' && editorState.originalTitle === document.title
              return (
                <button
                  key={document.title}
                  type="button"
                  className="lw-document-item"
                  data-active={isActive ? 'true' : 'false'}
                  onClick={() => openDocument(document.title)}
                >
                  <span className="lw-document-item__avatar">
                    {document.system ? 'S' : getMonogram(document.title).slice(0, 1)}
                  </span>
                  <span className="lw-document-item__body">
                    <strong>{document.title}</strong>
                    <span>{getContentTypeLabel(t, document.contentType)}</span>
                  </span>
                </button>
              )
            })
          )}
        </nav>
      </aside>

      <section className="lw-workspace">
        <header className="lw-toolbar">
          <div className="lw-toolbar__meta">
            <p className="lw-eyebrow">{t('editorEditEntry')}</p>
            <strong>{normalizeTitle(editorState.title) || t('untitledEntry')}</strong>
            <span>{t('characterCount', {count: countCharacters(editorState.text)})}</span>
          </div>
          <div className="lw-toolbar__actions">
            {baseDocument && !baseDocument.system ? (
              <button type="button" className="lw-button lw-button-danger" onClick={deleteCurrentDocument}>
                {t('delete')}
              </button>
            ) : null}
            <button
              type="button"
              className="lw-button lw-button-secondary"
              onClick={() => {
                if (editorState.mode === 'edit' && baseDocument) {
                  setEditorState(toEditorState(baseDocument))
                  return
                }
                setEditorState(createNewEditorState(suggestUntitledTitle(documents, t), t))
              }}
            >
              {t('cancel')}
            </button>
            <button type="button" className="lw-button lw-button-primary" onClick={saveEditor}>
              {t('save')}
            </button>
          </div>
        </header>

        <div className="lw-editor-grid">
          <label className="lw-field">
            <span>{t('titleLabel')}</span>
            <input
              type="text"
              value={editorState.title}
              placeholder={t('titlePlaceholder')}
              onChange={(event) => setEditorState({...editorState, title: event.target.value})}
            />
          </label>
          <label className="lw-field lw-field-select">
            <span>{t('contentTypeLabel')}</span>
            <select
              value={editorState.contentType}
              onChange={(event) => setEditorState({...editorState, contentType: event.target.value as EditorState['contentType']})}
            >
              {CONTENT_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {getContentTypeLabel(t, option.value)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="lw-pane-grid">
          <section className="lw-pane">
            <header className="lw-pane__header">
              <h2>{t('editorEditEntry')}</h2>
              <span>{dirty ? t('workspaceDirty') : t('workspaceReady')}</span>
            </header>
            <CodeEditor
              ariaLabel={t('entryEditorAriaLabel')}
              contentType={editorState.contentType}
              minHeight="calc(100vh - 240px)"
              placeholder={getEditorPlaceholder(t, editorState.contentType)}
              resolvedTheme={resolvedTheme}
              value={editorState.text}
              onChange={(value) => setEditorState({...editorState, text: value})}
            />
          </section>

          <section className="lw-pane">
            <header className="lw-pane__header">
              <h2>{t('livePreview')}</h2>
              <span>{getContentTypeLabel(t, previewDocument.contentType)}</span>
            </header>
            <div className="lw-preview-surface">
              <DocumentRenderer
                document={previewDocument}
                documents={documents}
                knownTitles={knownTitles}
                openDocument={openDocument}
              />
            </div>
          </section>
        </div>
      </section>
    </main>
  )
}

function toEditorState(document: LiteWikiDocument): EditorState {
  return {
    contentType: document.contentType,
    mode: 'edit',
    originalTitle: document.title,
    title: document.title,
    text: document.text,
  }
}

function createNewEditorState(title: string, t: ReturnType<typeof useTranslation>['t']): EditorState {
  return {
    contentType: DEFAULT_CONTENT_TYPE,
    mode: 'new',
    originalTitle: null,
    title,
    text: createInitialDraftBody(title, t),
  }
}

function confirmDiscardWhenDirty(dirty: boolean, t: ReturnType<typeof useTranslation>['t']): boolean {
  if (!dirty) return true
  return window.confirm(t('confirmDiscardDraft'))
}

function readResolvedTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light'
  return window.matchMedia(THEME_MEDIA_QUERY).matches ? 'dark' : 'light'
}
