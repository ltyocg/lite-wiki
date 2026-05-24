import {CodeEditor} from '$:/core/code-editor.tsx'
import {useResolvedColorScheme} from '$:/core/ui/hooks/useColorScheme.ts'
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
import {clsx} from 'clsx'
import {startTransition, useDeferredValue, useEffect, useMemo, useRef, useState} from 'react'
import {useTranslation} from 'react-i18next'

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
  const resolvedTheme = useResolvedColorScheme()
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
  const panelClassName = clsx(
    'rounded-3xl border border-slate-200/70 bg-white/72 p-4 backdrop-blur-xl',
    'shadow-[0_24px_64px_rgb(29_57_102_/_0.12)]',
    'dark:border-slate-700/60 dark:bg-slate-900/72 dark:shadow-[0_28px_68px_rgb(0_0_0_/_0.32)]',
  )
  const eyebrowClassName = 'text-[0.72rem] font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400'
  const buttonBaseClassName = 'rounded-xl border border-transparent px-3.5 py-2.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50'
  const primaryButtonClassName = clsx(
    buttonBaseClassName,
    'border-sky-200/70 bg-linear-to-br from-white/95 to-sky-100/90 text-sky-800 hover:from-white hover:to-sky-50',
    'dark:border-sky-300/20 dark:text-sky-100',
  )
  const secondaryButtonClassName = clsx(
    buttonBaseClassName,
    'border-slate-200/80 bg-white/80 text-slate-700 hover:border-slate-300 hover:bg-white',
    'dark:border-slate-700/80 dark:bg-slate-900/80 dark:text-slate-200 dark:hover:border-slate-600',
  )
  const dangerButtonClassName = clsx(
    buttonBaseClassName,
    'border-rose-200/70 bg-rose-50/85 text-rose-700 hover:bg-rose-50',
    'dark:border-rose-900/70 dark:bg-rose-950/30 dark:text-rose-200',
  )
  const inputClassName = clsx(
    'w-full min-w-0 rounded-2xl border border-slate-200/80 bg-white/85 px-3.5 py-3 text-slate-900 shadow-sm transition',
    'focus:border-sky-400 focus:ring-4 focus:ring-sky-200/60 dark:border-slate-700/80 dark:bg-slate-950/80 dark:text-slate-50 dark:focus:border-sky-300 dark:focus:ring-sky-500/20',
  )
  const documentItemClassName = (isActive: boolean) => clsx(
    'flex w-full items-center gap-3 rounded-2xl border border-slate-200/70 bg-white/90 p-3 text-left transition hover:border-slate-300/80 hover:bg-white',
    'dark:border-slate-700/70 dark:bg-slate-900/90 dark:hover:border-slate-600/80',
    isActive && 'border-sky-400/40 ring-4 ring-sky-200/60 dark:border-sky-400/30 dark:ring-sky-500/12',
  )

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
    <main className="grid min-h-screen gap-4 p-4 [grid-template-columns:minmax(240px,300px)_minmax(0,1fr)] max-[1100px]:[grid-template-columns:260px_minmax(0,1fr)] max-[780px]:grid-cols-1">
      <aside className="grid min-w-0 content-start gap-4">
        <header className={clsx(panelClassName, 'flex items-center justify-between gap-3')}>
          <div>
            <p className={eyebrowClassName}>{t('workspaceProjectLabel')}</p>
            <h1 className="text-[1.45rem] tracking-[-0.03em]">{site.title}</h1>
          </div>
          <button type="button" className={primaryButtonClassName} onClick={startNewDocument}>
            {t('newEntry')}
          </button>
        </header>

        <label className={clsx(panelClassName, 'grid gap-2.5')}>
          <span className={eyebrowClassName}>{t('searchEntries')}</span>
          <input
            type="search"
            className={inputClassName}
            value={query}
            placeholder={t('searchPlaceholder')}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>

        <nav
          className={clsx(
            'min-h-0 overflow-auto rounded-3xl border border-slate-200/70 bg-white/72 p-2.5 backdrop-blur-xl',
            'grid gap-2.5 shadow-[0_24px_64px_rgb(29_57_102_/_0.12)]',
            'dark:border-slate-700/60 dark:bg-slate-900/72 dark:shadow-[0_28px_68px_rgb(0_0_0_/_0.32)]',
          )}
          aria-label={t('allEntries')}
        >
          {filteredDocuments.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">{t('noMatchedDocuments')}</p>
          ) : (
            filteredDocuments.map((document) => {
              const isActive = editorState.mode === 'edit' && editorState.originalTitle === document.title
              return (
                <button
                  key={document.title}
                  type="button"
                  className={documentItemClassName(isActive)}
                  data-active={isActive ? 'true' : 'false'}
                  onClick={() => openDocument(document.title)}
                >
                  <span className="inline-grid size-9 shrink-0 place-items-center rounded-xl bg-linear-to-br from-sky-100 to-slate-200 text-sm font-bold text-slate-900 dark:from-sky-900 dark:to-slate-800 dark:text-slate-50">
                    {document.system ? 'S' : getMonogram(document.title).slice(0, 1)}
                  </span>
                  <span className="grid min-w-0 gap-1">
                    <strong className="block truncate text-[0.95rem] font-semibold text-slate-950 dark:text-slate-50">
                      {document.title}
                    </strong>
                    <span className="text-sm text-slate-500 dark:text-slate-400">{getContentTypeLabel(t, document.contentType)}</span>
                  </span>
                </button>
              )
            })
          )}
        </nav>
      </aside>

      <section className="grid min-w-0 gap-4 [grid-template-rows:auto_auto_minmax(0,1fr)]">
        <header className={clsx(panelClassName, 'flex flex-wrap items-center justify-between gap-3 max-[780px]:flex-col max-[780px]:items-stretch')}>
          <div className="flex flex-wrap items-center gap-3">
            <p className={eyebrowClassName}>{t('editorEditEntry')}</p>
            <strong>{normalizeTitle(editorState.title) || t('untitledEntry')}</strong>
            <span className="text-sm text-slate-500 dark:text-slate-400">{t('characterCount', {count: countCharacters(editorState.text)})}</span>
          </div>
          <div className="flex items-center gap-3 max-[780px]:flex-col max-[780px]:items-stretch">
            {baseDocument && !baseDocument.system ? (
              <button type="button" className={dangerButtonClassName} onClick={deleteCurrentDocument}>
                {t('delete')}
              </button>
            ) : null}
            <button
              type="button"
              className={secondaryButtonClassName}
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
            <button type="button" className={primaryButtonClassName} onClick={saveEditor}>
              {t('save')}
            </button>
          </div>
        </header>

        <div className="flex items-center gap-3 max-[780px]:flex-col max-[780px]:items-stretch">
          <label className="grid min-w-0 flex-1 gap-2">
            <span className={eyebrowClassName}>{t('titleLabel')}</span>
            <input
              type="text"
              className={inputClassName}
              value={editorState.title}
              placeholder={t('titlePlaceholder')}
              onChange={(event) => setEditorState({...editorState, title: event.target.value})}
            />
          </label>
          <label className="grid min-w-0 flex-1 gap-2 max-w-[220px] max-[780px]:max-w-none">
            <span className={eyebrowClassName}>{t('contentTypeLabel')}</span>
            <select
              className={inputClassName}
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

        <div className="grid min-h-0 gap-4 [grid-template-columns:minmax(0,1fr)_minmax(0,1fr)] max-[1100px]:grid-cols-1">
          <section className={clsx(panelClassName, 'grid min-h-0 gap-4 [grid-template-rows:auto_minmax(0,1fr)]')}>
            <header className="flex items-center justify-between gap-3">
              <h2 className="text-base tracking-[-0.02em]">{t('editorEditEntry')}</h2>
              <span className="text-sm text-slate-500 dark:text-slate-400">{dirty ? t('workspaceDirty') : t('workspaceReady')}</span>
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

          <section className={clsx(panelClassName, 'grid min-h-0 gap-4 [grid-template-rows:auto_minmax(0,1fr)]')}>
            <header className="flex items-center justify-between gap-3">
              <h2 className="text-base tracking-[-0.02em]">{t('livePreview')}</h2>
              <span className="text-sm text-slate-500 dark:text-slate-400">{getContentTypeLabel(t, previewDocument.contentType)}</span>
            </header>
            <div className="min-h-0 overflow-auto rounded-[1.25rem] border border-slate-200/70 bg-white/85 p-[18px] dark:border-slate-700/60 dark:bg-slate-950/75 max-[1100px]:min-h-[420px]">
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
