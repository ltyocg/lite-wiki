import { DragDropProvider, useDraggable } from '@dnd-kit/react'
import {
  type DocumentDropTarget,
  getDocumentDescendantIds,
  getDocumentInsertionIndex,
  type LiteWikiDocument
} from '@lite-wiki/wiki-domain/helpers'
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CatalogHeading } from './catalog-heading.tsx'
import { formatError, type PageDraft, type Translate } from './content.ts'
import { pageHref } from './navigation.ts'
import styles from './tree.module.css'
import {
  type TreeDragData,
  TreeDragOverlay,
  TreeDropZones,
  treeSensors,
  useOpenOnDragHover,
  useTreeRowDrop
} from './tree.tsx'
import uiStyles from './wiki-ui.module.css'

export type DocumentDraft = Pick<PageDraft, 'parentId' | 'title'> & {
  drop?: DocumentDropTarget
  move(parentId: string | null, drop: DocumentDropTarget): void
}

const draftDragId = -1

export function DocumentTree({
                               documents,
                               current,
                               ancestors,
                               draft,
                               onMove,
                               onCreate,
                               t
                             }: {
  documents: LiteWikiDocument[]
  current: string | undefined
  ancestors: LiteWikiDocument[]
  draft?: DocumentDraft
  onMove(sourceId: string, drop: DocumentDropTarget): LiteWikiDocument | undefined
  onCreate?: (parentId: string | null) => void
  t: Translate
}) {
  const [rootOpen, setRootOpen] = useState(true)
  const [openNodes, setOpenNodes] = useState(() => new Map<string, boolean>(ancestors.map(({ id }) => [id, true])))
  const [draggedId, setDraggedId] = useState<string | typeof draftDragId>()
  const [error, setError] = useState('')
  const [focusAfterMove, setFocusAfterMove] = useState<
    { id: string; previousDocuments: LiteWikiDocument[] } | typeof draftDragId
  >()
  const tree = useRef<HTMLDivElement>(null)
  const selection = draft ? null : current
  const lastSelection = useRef(selection)
  const children = Map.groupBy(documents, (entry) => entry.parentId)
  const descendants = typeof draggedId === 'string' ? getDocumentDescendantIds(documents, draggedId) : undefined

  const setOpen = useCallback((id: string, open: boolean) => {
    setOpenNodes((previous) => (previous.get(id) === open ? previous : new Map(previous).set(id, open)))
  }, [])

  useLayoutEffect(() => {
    if (lastSelection.current === selection) return
    lastSelection.current = selection
    if (selection !== undefined) setRootOpen(true)
    setOpenNodes((previous) => {
      if (ancestors.every(({ id }) => previous.get(id) === true)) return previous
      const next = new Map(previous)
      for (const { id } of ancestors) next.set(id, true)
      return next
    })
  }, [ancestors, selection])

  useEffect(() => {
    if (focusAfterMove === undefined) return
    let selector = '.' + CSS.escape(styles.draft)
    if (focusAfterMove !== draftDragId) {
      const { id, previousDocuments } = focusAfterMove
      if (documents === previousDocuments) return
      selector = `[data-document-id="${CSS.escape(id)}"] > a`
    }
    const frame = requestAnimationFrame(() => {
      const row = tree.current?.querySelector<HTMLElement>(selector)
      row?.focus({ preventScroll: true })
      if (focusAfterMove === draftDragId) row?.scrollIntoView({ block: 'nearest' })
      setFocusAfterMove(undefined)
    })
    return () => cancelAnimationFrame(frame)
  }, [documents, focusAfterMove])

  const branch = (parentId: string | null) => {
    const siblings = children.get(parentId) ?? []
    const pendingDocument = draft?.parentId === parentId ? draft : undefined
    if (!siblings.length && !pendingDocument) return null
    const rows = siblings.map((entry) => {
      const id = entry.id
      const open = openNodes.get(id) ?? parentId === null
      return (
        <DocumentRow
          key={`document:${id}`}
          entry={entry}
          current={selection === id}
          hasChildren={children.has(id) || draft?.parentId === id}
          open={open}
          dropDisabled={id === draggedId || descendants?.has(id) === true}
          setOpen={setOpen}
          onCreate={onCreate}
          t={t}
        >
          {open && branch(id)}
        </DocumentRow>
      )
    })
    if (pendingDocument) {
      const index = getDocumentInsertionIndex(siblings, pendingDocument.drop)
      rows.splice(index, 0, <DraftRow key="draft" title={pendingDocument.title} t={t}/>)
    }
    return <ul className={parentId === null ? styles.branch : `${styles.branch} ${styles.nestedBranch}`}>{rows}</ul>
  }

  return (
    <DragDropProvider<TreeDragData>
      sensors={treeSensors}
      onDragStart={({ operation }) => {
        setFocusAfterMove(undefined)
        const id = operation.source?.id
        if (id === draftDragId || typeof id === 'string') setDraggedId(id)
        setError('')
      }}
      onDragEnd={({ canceled, operation }) => {
        setDraggedId(undefined)
        const sourceId = operation.source?.id
        const drop = operation.target?.data.drop
        if (canceled || !drop) return
        if (sourceId === draftDragId && draft) {
          const target = documents.find(({ id }) => id === drop.targetId)
          if (!target) return
          draft.move(drop.position === 'inside' ? target.id : target.parentId, drop)
          if (drop.position === 'inside') setOpen(target.id, true)
          setFocusAfterMove(draftDragId)
          return
        }
        if (typeof sourceId !== 'string') return
        try {
          const moved = onMove(sourceId, drop)
          if (!moved) return
          if (drop.position === 'inside') setOpen(drop.targetId, true)
          setFocusAfterMove({ id: moved.id, previousDocuments: documents })
        } catch (failure) {
          setError(formatError(failure, t))
        }
      }}
    >
      <div className={rootOpen ? styles.expandedSection : undefined} ref={tree}>
        <CatalogHeading title={t('documents')} disclosure={{ open: rootOpen, toggle: () => setRootOpen(!rootOpen) }}>
          <button
            type="button"
            className={`${uiStyles.quiet} ${styles.rootAction}`}
            aria-label={t('newRootPage')}
            title={t('newRootPage')}
            disabled={!onCreate}
            onClick={() => onCreate?.(null)}
          >
            <span aria-hidden="true">＋</span>
          </button>
        </CatalogHeading>
        {rootOpen && branch(null)}
        {error && (
          <p className={uiStyles.error} role="alert">
            {error}
          </p>
        )}
      </div>
      <TreeDragOverlay/>
    </DragDropProvider>
  )
}

function DraftRow({ title, t }: { title: string; t: Translate }) {
  const label = title || t('untitled')
  const { ref, isDragSource } = useDraggable<TreeDragData>({ id: draftDragId, data: { title: label } })
  const setElement = useCallback(
    (node: HTMLLIElement | null) => {
      ref(node)
      node?.scrollIntoView({ block: 'nearest' })
    },
    [ref]
  )

  return (
    <li
      ref={setElement}
      className={styles.draft}
      role="listitem"
      aria-current="true"
      aria-keyshortcuts="Space"
      tabIndex={0}
      data-drag-source={isDragSource || undefined}
    >
      <span>{label}</span>
      <small className={styles.draftLabel}>{t('draft')}</small>
    </li>
  )
}

function DocumentRow({
                       entry,
                       current,
                       hasChildren,
                       open,
                       dropDisabled,
                       setOpen,
                       onCreate,
                       t,
                       children
                     }: {
  entry: LiteWikiDocument
  current: boolean
  hasChildren: boolean
  open: boolean
  dropDisabled: boolean
  setOpen(id: string, open: boolean): void
  onCreate?: (parentId: string) => void
  t: Translate
  children: ReactNode
}) {
  const { id, title } = entry
  const draggable = useDraggable<TreeDragData>({ id, data: { title } })
  const targets = useTreeRowDrop(id, dropDisabled)
  useOpenOnDragHover(open, hasChildren && targets.inside.isDropTarget, id, setOpen)

  const toggleLabel = t(open ? 'collapseDocument' : 'expandDocument', { title })
  const newChildLabel = t('newChildPage', { title })
  return (
    <li>
      <div
        className={current ? `${styles.row} ${styles.currentRow}` : styles.row}
        data-document-id={id}
        data-drag-source={draggable.isDragSource || undefined}
        data-drop-position={targets.position}
      >
        {hasChildren && (
          <button
            type="button"
            className={styles.toggle}
            aria-expanded={open}
            aria-label={toggleLabel}
            title={toggleLabel}
            onClick={() => setOpen(id, !open)}
          >
            <span aria-hidden="true">{open ? '▾' : '▸'}</span>
          </button>
        )}
        <a
          ref={draggable.ref}
          className={[styles.entry, hasChildren && styles.entryWithToggle, onCreate && styles.entryWithAction]
            .filter(Boolean)
            .join(' ')}
          href={pageHref(id)}
          role="link"
          aria-current={current ? 'page' : undefined}
          aria-keyshortcuts="Space"
          draggable={false}
          onDoubleClick={
            hasChildren
              ? (event) => {
                if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
                setOpen(id, !open)
              }
              : undefined
          }
        >
          {title}
        </a>
        {onCreate && (
          <button
            type="button"
            className={styles.create}
            aria-label={newChildLabel}
            title={newChildLabel}
            onClick={() => onCreate(id)}
          >
            <span aria-hidden="true">＋</span>
          </button>
        )}
        <TreeDropZones targets={targets}/>
      </div>
      {children}
    </li>
  )
}
