import { useApplicationHost, useResourceChanges, useResourceSnapshot, useTranslation } from '@lite-wiki/react/hooks'
import {
  createComponentResourceId,
  createFileTreeDirectory,
  type DocumentDropTarget,
  documentsBundleId,
  getContentTypeLabel,
  type LiteWikiEntity,
  parseComponentReference,
  readWikiContent,
  rewriteResourceImports
} from '@lite-wiki/wiki-domain/helpers'
import { Fragment, useEffect, useId, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { CatalogPane } from './catalog-pane.tsx'
import { ancestorsOf, Brand, Catalog } from './catalog.tsx'
import {
  deletePage,
  entityKind,
  formatError,
  moveDocument,
  moveFile,
  type PageDraft,
  sameEditablePage,
  savePage
} from './content.ts'
import type { DocumentDraft } from './document-tree.tsx'
import editorStyles from './editor.module.css'
import { Editor } from './editor.tsx'
import { pageHref } from './navigation.ts'
import type { LoadPage } from './preview.ts'
import readerStyles from './reader.module.css'
import { Reader } from './reader.tsx'
import { Search, searchCommand } from './search.tsx'
import type { ServerSave } from './server-save.ts'
import styles from './wiki-ui.module.css'

type EditorSession = {
  page: LiteWikiEntity | null
  draft: PageDraft
  dirty?: true
  drop?: DocumentDropTarget
  revision?: number
}

const noServerSubscription = () => () => {}
const noServerStatus = () => undefined

export function WikiUI({
  load,
  serverSave,
  initialPending,
  onPendingChange
}: {
  load: LoadPage
  serverSave?: ServerSave
  initialPending: boolean
  onPendingChange(pending: boolean): void
}) {
  const application = useApplicationHost()
  const { resourceStore: store, localization } = application
  const wiki = useResourceSnapshot(store, readWikiContent)
  const { language, t } = useTranslation(localization, '@lite-wiki/wiki-ui')
  const [hash, setHash] = useState(() => window.location.hash)
  const [editors, setEditors] = useState(() => new Map<string, EditorSession>())
  const [pending, setPending] = useState(initialPending)
  const [exportError, setExportError] = useState('')
  const saveStatus = useSyncExternalStore(
    serverSave?.subscribe ?? noServerSubscription,
    serverSave?.getStatus ?? noServerStatus
  )
  const catalogId = useId()

  const { documents } = wiki
  const files = [...wiki.userComponents, ...wiki.userStyles].sort((a, b) => a.path.localeCompare(b.path, language))
  const entries = [...documents, ...files]
  const home = documents.find((entry) => entry.parentId === null) ?? files[0]
  const homeHref = home ? pageHref(home.id) : '#'
  const params = new URLSearchParams(hash.slice(1))
  const id = params.get('page')
  const requestedPage = id === null ? undefined : entries.find((item) => item.id === id)
  const invalidPage = id !== null && !requestedPage
  const page = requestedPage ?? home
  const section = invalidPage ? null : params.get('section')
  const editorKey = page?.id ?? ''
  const editor = editors.get(editorKey)
  const editing = Boolean(editor)
  const creating = editor?.page === null
  const documentDraft: DocumentDraft | undefined =
    creating && entityKind(editor.draft.contentType) === 'document'
      ? {
          title: editor.draft.title,
          parentId: editor.draft.parentId,
          drop: editor.drop,
          move: (parentId, drop) => setEditor({ ...editor, draft: { ...editor.draft, parentId }, dirty: true, drop })
        }
      : undefined
  const hasUnappliedDrafts = [...editors.values()].some((session) => session.dirty)
  const ancestors = ancestorsOf(page, documents)
  const creationParent = creating ? documents.find(({ id }) => id === editor.draft.parentId) : undefined
  const breadcrumbs = creating ? ancestorsOf(creationParent, documents) : ancestors
  if (creationParent) breadcrumbs.push(creationParent)
  const languageControl = (
    <button
      type="button"
      className={styles.quiet}
      lang={language === 'en' ? 'zh-CN' : 'en'}
      onClick={() => void localization.changeLanguage(language === 'en' ? 'zh-CN' : 'en')}
    >
      {language === 'en' ? '简体中文' : 'English'}
    </button>
  )

  useResourceChanges(store, ({ changes, bundleIds }) => {
    if (serverSave) return
    if (
      bundleIds.includes(documentsBundleId) ||
      changes.some(({ previous, next }) =>
        [previous, next].some((record) => {
          if (!record || record.readonly === true) return false
          const { resourceType } = record.fields
          return (
            typeof resourceType === 'string' && ['document', 'component', 'style', 'directory'].includes(resourceType)
          )
        })
      )
    ) {
      onPendingChange(true)
      setPending(true)
    }
  })

  useEffect(() => {
    const controller = new AbortController()
    window.addEventListener('hashchange', () => setHash(window.location.hash), { signal: controller.signal })
    return () => controller.abort()
  }, [])

  const shouldWarnOnLeave = hasUnappliedDrafts || (saveStatus === undefined ? pending : saveStatus !== 'saved')
  useEffect(() => {
    if (!shouldWarnOnLeave) return
    const abortController = new AbortController()
    window.addEventListener('beforeunload', (event) => event.preventDefault(), { signal: abortController.signal })
    return () => abortController.abort()
  }, [shouldWarnOnLeave])

  useLayoutEffect(() => {
    // 资源变化可能先于 hashchange 到达，不要覆盖已发起的新导航。
    if (!invalidPage || window.location.hash !== hash) return
    window.location.replace(homeHref)
    setHash(window.location.hash)
  }, [hash, homeHref, invalidPage])

  useLayoutEffect(() => {
    if (editing || !section) window.scrollTo(0, 0)
  }, [editing, hash, section])

  const setEditor = (session?: EditorSession) => {
    setEditors((current) => {
      const next = new Map(current)
      if (session) next.set(editorKey, session)
      else next.delete(editorKey)
      return next
    })
  }

  const startEditor = (original: LiteWikiEntity | null, parentId: string | null = null) => {
    setEditor({
      page: original,
      draft: {
        contentType: original?.contentType ?? 'text/markdown',
        title: original?.title ?? '',
        parentId: original?.kind === 'document' ? original.parentId : parentId,
        source: original?.source ?? '',
        previewSource: original?.kind === 'component' ? original.previewSource : ''
      }
    })
  }

  const create = (parentId: string | null) => startEditor(null, parentId)
  const createAtRoot = () => create(null)
  return (
    <>
      <CatalogPane catalogId={catalogId} label={t('catalog')}>
        <Catalog
          id={catalogId}
          documents={documents}
          files={files}
          directories={wiki.userDirectories}
          page={page}
          ancestors={documentDraft ? breadcrumbs : ancestors}
          draft={documentDraft}
          locale={language}
          onDocumentMove={(id, drop) => moveDocument(store, id, drop)}
          onFileMove={(sourcePath, drop) => {
            const moved = moveFile(store, sourcePath, drop, language)
            if (!moved || moved.pathChanges.size === 0) return moved?.movedPath

            const idChanges = new Map(
              Array.from(moved.pathChanges, ([from, to]) => [
                createComponentResourceId(from),
                createComponentResourceId(to)
              ])
            )
            setEditors((current) => rebaseEditors(current, moved, idChanges))
            const nextId = page && idChanges.get(page.id)
            if (nextId) {
              history.replaceState(history.state, '', pageHref(nextId, section))
              setHash(window.location.hash)
            }
            return moved.movedPath
          }}
          onCreate={editing ? undefined : create}
          onCreateFile={
            editing
              ? undefined
              : (parent) =>
                  setEditor({
                    page: null,
                    draft: {
                      contentType: 'text/tsx',
                      title: parent ? parent + '/' : '',
                      parentId: null,
                      source: '',
                      previewSource: ''
                    }
                  })
          }
          onCreateDirectory={(parent, name) => createFileTreeDirectory(store, parent, name)}
          homeHref={homeHref}
          languageControl={languageControl}
          t={t}
        />
      </CatalogPane>
      <div className={editing ? styles.editingMain : undefined}>
        <header className={styles.bar}>
          <div className={styles.mobileBrand}>
            <Brand href={homeHref} mobile />
          </div>
          <nav className={styles.crumbs} aria-label={t('location')}>
            {breadcrumbs.map((parent) => (
              <a key={parent.id} className={styles.crumbLink} href={pageHref(parent.id)}>
                {parent.title}
              </a>
            ))}
            <span className={styles.currentCrumb} aria-current="page">
              {creating ? t('newPage') : (page?.title ?? t('documents'))}
            </span>
          </nav>
          <div className={styles.barActions}>
            <button
              type="button"
              className={`${styles.quiet} ${styles.mobileSearch}`}
              {...searchCommand}
              aria-haspopup="dialog"
            >
              {t('catalog')}
            </button>
            {saveStatus && (
              <span className={styles.serverSave} data-server-save={saveStatus} role="status">
                {t(`serverSave.${saveStatus}`)}
              </span>
            )}
            {saveStatus === 'failed' && (
              <button type="button" className={styles.quiet} onClick={serverSave?.retry}>
                {t('serverSave.retry')}
              </button>
            )}
            {editing ? (
              <Fragment key="editor">
                <button type="button" className={styles.quiet} onClick={() => setEditor()}>
                  {t('cancel')}
                </button>
                <button type="submit" form="wiki-edit-form" className={styles.primary}>
                  {t('apply')}
                </button>
              </Fragment>
            ) : (
              <Fragment key="reader">
                <button type="button" className={`${styles.quiet} ${styles.mobileCreate}`} onClick={createAtRoot}>
                  {t('newPage')}
                </button>
                {page && (
                  <button type="button" className={styles.quiet} onClick={() => startEditor(page)}>
                    {t('edit')}
                  </button>
                )}
              </Fragment>
            )}
            {(!editing || serverSave) && (
              <button
                type="button"
                className={styles.download}
                data-pending={(!serverSave && pending) || undefined}
                title={!serverSave && pending ? t('pending') : undefined}
                aria-description={!serverSave && pending ? t('pending') : undefined}
                onClick={() => {
                  try {
                    application.saveHtml()
                    if (!serverSave) {
                      onPendingChange(false)
                      setPending(false)
                    }
                    setExportError('')
                  } catch (error) {
                    setExportError(formatError(error, t))
                  }
                }}
              >
                {t('download')}
              </button>
            )}
          </div>
        </header>

        <main id="wiki-content" className={editing ? editorStyles.editing : readerStyles.reading}>
          {(!editing || serverSave) && exportError && (
            <p className={styles.error} role="alert">
              {exportError}
            </p>
          )}
          {editor ? (
            <Editor
              key={editorKey + ':' + (editor.revision ?? 0)}
              page={editor.page}
              draft={editor.draft}
              wiki={wiki}
              load={load}
              t={t}
              onDraftChange={(draft) => setEditor({ ...editor, draft, dirty: true })}
              save={(draft) => {
                const savedId = savePage(store, editor.page, draft, t, editor.drop)
                setEditor()
                window.location.hash = pageHref(savedId)
              }}
              remove={() => {
                if (!editor.page) return
                deletePage(store, editor.page)
                setEditor()
                window.location.hash =
                  editor.page.kind === 'document' && editor.page.parentId ? pageHref(editor.page.parentId) : ''
              }}
            />
          ) : page ? (
            <article aria-label={page.title}>
              <p className={readerStyles.format}>{getContentTypeLabel(t, page.contentType)}</p>
              <div className={readerStyles.prose}>
                {page.kind !== 'document' && <h1 className={readerStyles.pageTitle}>{page.title}</h1>}
                <Reader key={page.id} page={page} wiki={wiki} load={load} section={section} t={t} />
              </div>
            </article>
          ) : (
            <div className={readerStyles.prose}>
              <h1 className={readerStyles.pageTitle}>LiteWiki</h1>
              <p>{t('emptyWiki')}</p>
              <button type="button" className={styles.primary} onClick={createAtRoot}>
                {t('newPage')}
              </button>
            </div>
          )}
        </main>
      </div>
      <Search items={entries} current={page?.id} languageControl={languageControl} t={t} />
    </>
  )
}

function rebaseEditors(
  editors: Map<string, EditorSession>,
  { previous, wiki, pathChanges }: NonNullable<ReturnType<typeof moveFile>>,
  idChanges: ReadonlyMap<string, string>
): Map<string, EditorSession> {
  if (editors.size === 0) return editors
  const before = new Map(
    [...previous.documents, ...previous.userComponents, ...previous.userStyles].map((page) => [page.id, page])
  )
  const after = new Map([...wiki.documents, ...wiki.userComponents, ...wiki.userStyles].map((page) => [page.id, page]))
  const next = new Map<string, EditorSession>()

  for (const [key, session] of editors) {
    const { draft, page } = session
    const path = page && page.kind !== 'document' ? page.path : undefined
    const movedPath = path ? pathChanges.get(path) : undefined
    const title = movedPath && draft.title === path ? movedPath : draft.title
    const origin =
      entityKind(draft.contentType) === 'component' ? (path ?? parseComponentReference(draft.title)?.path) : undefined
    const nextOrigin = origin && (pathChanges.get(origin) ?? origin)
    const source =
      draft.contentType === 'text/css' || draft.contentType === 'text/plain'
        ? draft.source
        : rewriteResourceImports(draft.source, pathChanges, origin, nextOrigin)
    const previewSource = rewriteResourceImports(draft.previewSource, pathChanges, origin, nextOrigin)
    const updated = title !== draft.title || source !== draft.source || previewSource !== draft.previewSource
    const saved = page && before.get(page.id)
    const nextPage =
      page && saved && sameEditablePage(saved, page) ? (after.get(idChanges.get(page.id) ?? page.id) ?? page) : page
    next.set(idChanges.get(key) ?? key, {
      ...session,
      page: nextPage,
      ...(updated ? { draft: { ...draft, title, source, previewSource }, revision: (session.revision ?? 0) + 1 } : {})
    })
  }
  return next
}
