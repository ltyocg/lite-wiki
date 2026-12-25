import { useApplicationHost, useResourceChanges, useResourceSnapshot, useTranslation } from '@lite-wiki/react/hooks'
import {
  createComponentResourceId,
  createFileTreeDirectory,
  type DocumentDropTarget,
  documentsBundleId,
  getContentTypeLabel,
  type LiteWikiDocument,
  type LiteWikiEntity,
  parseComponentReference,
  readWikiContent,
  readWikiDocuments,
  rewriteResourceImports
} from '@lite-wiki/wiki-domain/helpers'
import type { PageDraft } from '@lite-wiki/wiki-domain/page-edit'
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { CatalogPane } from './catalog-pane.tsx'
import { ancestorsOf, Brand, Catalog } from './catalog.tsx'
import { deletePage, entityKind, formatError, moveDocument, moveFile, sameEditablePage, savePage } from './content.ts'
import type { DocumentDraft } from './document-tree.tsx'
import editorStyles from './editor.module.css'
import { Editor } from './editor.tsx'
import { Icon } from './icon.tsx'
import { pageHref } from './navigation.ts'
import type { LoadPage } from './page-loader.ts'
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

const newDocumentKey = 'new:document'
const newFileKey = 'new:file'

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
  const [activeCreationKey, setActiveCreationKey] = useState<typeof newDocumentKey | typeof newFileKey | null>(null)
  const latestDrafts = useRef(new Map<string, PageDraft>())
  const [pending, setPending] = useState(initialPending)
  const [exportError, setExportError] = useState('')
  const [catalogOpen, setCatalogOpen] = useState(true)
  const saveStatus = useSyncExternalStore(
    serverSave?.subscribe ?? noServerSubscription,
    serverSave?.getStatus ?? noServerStatus
  )
  const catalogId = useId()

  const { documents, userComponents, userStyles } = wiki
  // 快照与语言不变时复用排序与合并结果，保持下游组件的 props 身份稳定。
  const files = useMemo(
    () => [...userComponents, ...userStyles].sort((a, b) => a.path.localeCompare(b.path, language)),
    [userComponents, userStyles, language]
  )
  const entries = useMemo(() => [...documents, ...files], [documents, files])
  const entriesById = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries])
  const home = documents.find((entry) => entry.parentId === null) ?? files[0]
  const homeHref = home ? pageHref(home.id) : '#'
  const params = new URLSearchParams(hash.slice(1))
  const id = params.get('page')
  const requestedPage = id === null ? undefined : entriesById.get(id)
  const invalidPage = id !== null && !requestedPage
  const page = requestedPage ?? home
  const section = invalidPage ? null : params.get('section')
  const editorKey = activeCreationKey ?? (page?.id && editors.has(page.id) ? page.id : null)
  const rawEditor = editorKey !== null ? editors.get(editorKey) : undefined
  const editor = rawEditor && (rawEditor.page === null || entriesById.has(rawEditor.page.id)) ? rawEditor : undefined
  const editing = Boolean(editor)
  const creating = editor?.page === null
  const documentDraft: DocumentDraft | undefined =
    creating && editorKey !== null && entityKind(editor.draft.contentType) === 'document'
      ? {
          title: editor.draft.title,
          parentId: editor.draft.parentId,
          drop: editor.drop,
          move: (parentId, drop) => {
            const latest = latestDrafts.current.get(editorKey) ?? editor.draft
            const nextDraft = { ...latest, parentId }
            latestDrafts.current.set(editorKey, nextDraft)
            setEditors((current) => {
              const currentSession = current.get(editorKey)
              if (!currentSession) return current
              const next = new Map(current)
              next.set(editorKey, { ...currentSession, draft: nextDraft, dirty: true, drop })
              return next
            })
          }
        }
      : undefined
  const dirtyIds = useMemo(
    () =>
      new Set(
        Array.from(editors.entries()).flatMap(([key, session]) =>
          session.dirty && (session.page === null || entriesById.has(session.page.id)) ? [key] : []
        )
      ),
    [editors, entriesById]
  )
  const hasUnappliedDrafts = dirtyIds.size > 0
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
      <Icon name="globe" />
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
    window.addEventListener(
      'hashchange',
      () => {
        setHash(window.location.hash)
        setActiveCreationKey(null)
      },
      { signal: controller.signal }
    )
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

  const clearEditor = (key: string) => {
    latestDrafts.current.delete(key)
    if (key === activeCreationKey) setActiveCreationKey(null)
    setEditors((current) => {
      if (!current.has(key)) return current
      const next = new Map(current)
      next.delete(key)
      return next
    })
  }

  const startEditor = (original: LiteWikiEntity | null, parentId: string | null = null) => {
    const key = original ? original.id : newDocumentKey
    const draft = {
      contentType: original?.contentType ?? 'text/markdown',
      title: original?.title ?? '',
      parentId: original?.kind === 'document' ? original.parentId : parentId,
      source: original?.source ?? '',
      previewSource: original?.kind === 'component' ? original.previewSource : ''
    }
    latestDrafts.current.set(key, draft)
    setActiveCreationKey(original ? null : newDocumentKey)
    setEditors((current) => new Map(current).set(key, { page: original, draft }))
  }

  const create = (parentId: string | null) => startEditor(null, parentId)
  const createAtRoot = () => create(null)
  return (
    <>
      <CatalogPane catalogId={catalogId} label={t('catalog')} hidden={!catalogOpen}>
        <Catalog
          id={catalogId}
          documents={documents}
          files={files}
          directories={wiki.userDirectories}
          page={page}
          ancestors={documentDraft ? breadcrumbs : ancestors}
          dirtyIds={dirtyIds}
          draft={documentDraft}
          locale={language}
          onDocumentMove={(id, drop) => {
            const moved = moveDocument(store, id, drop)
            if (moved) {
              const nextDocuments = readWikiDocuments(store)
              setEditors((current) => rebaseDocumentEditors(current, documents, nextDocuments))
            }
            return moved
          }}
          onFileMove={(sourcePath, drop) => {
            const moved = moveFile(store, sourcePath, drop, language)
            if (!moved || moved.pathChanges.size === 0) return moved?.movedPath

            const idChanges = new Map(
              Array.from(moved.pathChanges, ([from, to]) => [
                createComponentResourceId(from),
                createComponentResourceId(to)
              ])
            )
            setEditors((current) => rebaseEditors(current, moved, idChanges, latestDrafts.current))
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
              : (parent) => {
                  const draft: PageDraft = {
                    contentType: 'text/tsx',
                    title: parent ? parent + '/' : '',
                    parentId: null,
                    source: '',
                    previewSource: ''
                  }
                  latestDrafts.current.set(newFileKey, draft)
                  setActiveCreationKey(newFileKey)
                  setEditors((current) => new Map(current).set(newFileKey, { page: null, draft }))
                }
          }
          onCreateDirectory={(parent, name) => createFileTreeDirectory(store, parent, name)}
          homeHref={homeHref}
          languageControl={languageControl}
          t={t}
        />
      </CatalogPane>
      <div className={editing ? `${styles.workspace} ${styles.editingMain}` : styles.workspace}>
        <header className={styles.bar}>
          <button
            type="button"
            className={`${styles.quiet} ${styles.catalogToggle}`}
            aria-controls={catalogId}
            aria-expanded={catalogOpen}
            aria-label={t('catalog')}
            title={t('catalog')}
            onClick={() => setCatalogOpen(!catalogOpen)}
          >
            <Icon name="panel" size={18} />
          </button>
          <div className={styles.mobileBrand}>
            <Brand href={homeHref} mobile />
          </div>
          <nav className={styles.crumbs} aria-label={t('location')}>
            {breadcrumbs.map((parent) => (
              <Fragment key={parent.id}>
                <a className={styles.crumbLink} href={pageHref(parent.id)}>
                  {parent.title}
                </a>
                <Icon name="chevron" size={12} />
              </Fragment>
            ))}
            <span className={styles.currentCrumb} aria-current="page">
              {creating ? t('newPage') : (page?.title ?? t('documents'))}
            </span>
            {!editing && page && <span className={styles.format}>{getContentTypeLabel(t, page.contentType)}</span>}
          </nav>
          <div className={styles.barActions}>
            <button
              type="button"
              className={`${styles.quiet} ${styles.mobileSearch}`}
              {...searchCommand}
              aria-haspopup="dialog"
              aria-label={t('find')}
            >
              <Icon name="search" size={19} />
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
            {saveStatus === 'conflict' && (
              <button type="button" className={styles.quiet} onClick={() => window.location.reload()}>
                {t('serverSave.reload')}
              </button>
            )}
            {editing ? (
              <Fragment key="editor">
                <button type="button" className={styles.quiet} onClick={() => editorKey && clearEditor(editorKey)}>
                  {t('cancel')}
                </button>
                <button type="submit" form="wiki-edit-form" className={styles.primary}>
                  {t('apply')}
                </button>
              </Fragment>
            ) : (
              <Fragment key="reader">
                <button
                  type="button"
                  className={`${styles.quiet} ${styles.mobileCreate}`}
                  aria-label={t('newPage')}
                  onClick={createAtRoot}
                >
                  <Icon name="plus" size={20} />
                </button>
                {page && (
                  <button type="button" className={styles.quiet} aria-label={t('edit')} onClick={() => startEditor(page)}>
                    <Icon name="edit" />
                    <span className={styles.actionLabel}>{t('edit')}</span>
                  </button>
                )}
              </Fragment>
            )}
            {(!editing || serverSave) && (
              <button
                type="button"
                className={`${styles.primary} ${styles.download}`}
                aria-label={t('download')}
                data-pending={(!serverSave && pending) || undefined}
                title={!serverSave && pending ? t('pending') : undefined}
                aria-description={!serverSave && pending ? t('pending') : undefined}
                onClick={async () => {
                  try {
                    await application.saveHtml()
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
                <Icon name="download" size={17} />
                <span className={styles.actionLabel}>{t('download')}</span>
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
          {editor && editorKey ? (
            <Editor
              key={editorKey + ':' + (editor.revision ?? 0)}
              page={editor.page}
              draft={latestDrafts.current.get(editorKey) ?? editor.draft}
              wiki={wiki}
              load={load}
              t={t}
              onDraftChange={(nextDraft) => {
                latestDrafts.current.set(editorKey, nextDraft)
                const shouldSyncState =
                  !editor.dirty ||
                  (creating &&
                    (nextDraft.title !== editor.draft.title ||
                      entityKind(nextDraft.contentType) !== entityKind(editor.draft.contentType)))
                if (!shouldSyncState) return
                setEditors((current) => {
                  const session = current.get(editorKey)
                  if (!session) return current
                  const next = new Map(current)
                  next.set(editorKey, {
                    ...session,
                    dirty: true,
                    ...(creating ? { draft: nextDraft } : {})
                  })
                  return next
                })
              }}
              save={(draft) => {
                const savedId = savePage(store, editor.page, draft, t, editor.drop)
                clearEditor(editorKey)
                const nextDocuments = readWikiDocuments(store)
                setEditors((current) => rebaseDocumentEditors(current, documents, nextDocuments))
                window.location.hash = pageHref(savedId)
              }}
              remove={() => {
                if (!editor.page) return
                deletePage(store, editor.page)
                clearEditor(editorKey)
                window.location.hash =
                  editor.page.kind === 'document' && editor.page.parentId ? pageHref(editor.page.parentId) : ''
              }}
            />
          ) : page ? (
            <article aria-label={page.title}>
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

function rebaseDocumentEditors(
  editors: Map<string, EditorSession>,
  previousDocuments: readonly LiteWikiDocument[],
  nextDocuments: readonly LiteWikiDocument[]
) {
  if (editors.size === 0) return editors
  const before = new Map(previousDocuments.map((document) => [document.id, document]))
  const after = new Map(nextDocuments.map((document) => [document.id, document]))
  const next = new Map<string, EditorSession>()
  let changed = false

  for (const [key, session] of editors) {
    const { page } = session
    if (page?.kind !== 'document') {
      next.set(key, session)
      continue
    }
    const updatedPage = after.get(page.id)
    if (!updatedPage) {
      changed = true
      continue
    }
    const saved = before.get(page.id)
    if (saved && sameEditablePage(saved, page) && updatedPage !== page) {
      changed = true
      next.set(key, { ...session, page: updatedPage })
      continue
    }
    next.set(key, session)
  }
  return changed ? next : editors
}

function rebaseEditors(
  editors: Map<string, EditorSession>,
  { previous, wiki, pathChanges }: NonNullable<ReturnType<typeof moveFile>>,
  idChanges: ReadonlyMap<string, string>,
  latestDrafts: Map<string, PageDraft>
) {
  if (editors.size === 0) return editors
  const before = new Map(
    [...previous.documents, ...previous.userComponents, ...previous.userStyles].map((page) => [page.id, page])
  )
  const after = new Map([...wiki.documents, ...wiki.userComponents, ...wiki.userStyles].map((page) => [page.id, page]))
  const next = new Map<string, EditorSession>()

  for (const [key, session] of editors) {
    const draft = latestDrafts.get(key) ?? session.draft
    const { page } = session
    const path = page && page.kind !== 'document' ? page.path : undefined
    const movedPath = path ? pathChanges.get(path) : undefined
    const title = movedPath && draft.title === path ? movedPath : draft.title
    const origin =
      entityKind(draft.contentType) === 'component' ? (path ?? parseComponentReference(draft.title)?.path) : undefined
    const nextOrigin = origin && (pathChanges.get(origin) ?? origin)
    const source =
      draft.contentType === 'text/css' || draft.contentType === 'text/plain'
        ? draft.source
        : rewriteResourceImports(draft.source, pathChanges, origin, nextOrigin, {
            mdx: draft.contentType === 'text/mdx'
          })
    const previewSource = rewriteResourceImports(draft.previewSource, pathChanges, origin, nextOrigin)
    const updated = title !== draft.title || source !== draft.source || previewSource !== draft.previewSource
    const saved = page && before.get(page.id)
    const nextPage =
      page && saved && sameEditablePage(saved, page) ? (after.get(idChanges.get(page.id) ?? page.id) ?? page) : page
    const nextKey = idChanges.get(key) ?? key
    const nextDraft = updated ? { ...draft, title, source, previewSource } : draft
    if (nextKey !== key) latestDrafts.delete(key)
    latestDrafts.set(nextKey, nextDraft)
    next.set(nextKey, {
      ...session,
      page: nextPage,
      draft: nextDraft,
      ...(updated ? { revision: (session.revision ?? 0) + 1 } : {})
    })
  }
  return next
}
