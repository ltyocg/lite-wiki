import { DragDropProvider, useDraggable } from '@dnd-kit/react'
import {
  buildFileTree,
  type FileDropTarget,
  fileParentPath,
  type FileTreeNode,
  type LiteWikiDirectory,
  type LiteWikiFile
} from '@lite-wiki/wiki-domain/helpers'
import { type ReactNode, type Ref, useCallback, useId, useLayoutEffect, useRef, useState } from 'react'
import { CatalogHeading } from './catalog-heading.tsx'
import { formatError, type Translate } from './content.ts'
import styles from './file-tree.module.css'
import { pageHref } from './navigation.ts'
import treeStyles from './tree.module.css'
import {
  type TreeDragData,
  TreeDragOverlay,
  TreeDropZones,
  treeSensors,
  useOpenOnDragHover,
  useTreeDropTarget,
  useTreeRowDrop
} from './tree.tsx'
import uiStyles from './wiki-ui.module.css'

export function FileTree({
                           files,
                           directories,
                           current,
                           locale,
                           onMove,
                           onCreateFile,
                           onCreateDirectory,
                           t
                         }: {
  files: LiteWikiFile[]
  directories: LiteWikiDirectory[]
  current: string | undefined
  locale: string
  onMove(sourcePath: string, drop: FileDropTarget): string | undefined
  onCreateFile?: (parent: string) => void
  onCreateDirectory(parent: string, name: string): string
  t: Translate
}) {
  const [expanded, setExpanded] = useState(() => new Set(current ? parentPaths(current) : []))
  const [draggedPath, setDraggedPath] = useState<string>()
  const [focusPath, setFocusPath] = useState<string>()
  const [directoryDraft, setDirectoryDraft] = useState<{ parent: string; name: string }>()
  const [error, setError] = useState('')
  const container = useRef<HTMLDivElement>(null)
  const tree = buildFileTree([...files, ...directories], locale)
  const open = expanded.has('')

  const setOpen = useCallback((path: string, open: boolean) => {
    setExpanded((previous) => {
      if (previous.has(path) === open) return previous
      const next = new Set(previous)
      if (open) next.add(path)
      else next.delete(path)
      return next
    })
  }, [])

  useLayoutEffect(() => {
    if (current) setExpanded((previous) => new Set([...previous, ...parentPaths(current)]))
  }, [current])

  useLayoutEffect(() => {
    if (!focusPath) return
    const frame = requestAnimationFrame(() => {
      const control = container.current?.querySelector<HTMLElement>(
        `[data-file-path="${CSS.escape(focusPath)}"] > :is(a, button)`
      )
      if (!control) return
      control.focus({ preventScroll: true })
      control.scrollIntoView({ block: 'nearest' })
      setFocusPath(undefined)
    })
    return () => cancelAnimationFrame(frame)
  }, [directories, files, focusPath])

  const createMenu = (path: string) => {
    const root = path === ''
    if (!root && !onCreateFile) return null
    return (
      <CreateMenu
        className={root ? `${uiStyles.quiet} ${treeStyles.rootAction}` : treeStyles.create}
        disabled={!onCreateFile}
        file={() => {
          setOpen(path, true)
          onCreateFile?.(path)
        }}
        directory={() => {
          setError('')
          setOpen(path, true)
          setDirectoryDraft({ parent: path, name: '' })
        }}
        t={t}
      />
    )
  }

  const branch = (path: string): ReactNode => {
    const nodes = tree.get(path) ?? []
    const draft = directoryDraft?.parent === path ? directoryDraft : undefined
    if (!nodes.length && !draft) return null
    return (
      <ul className={path === '' ? treeStyles.branch : `${treeStyles.branch} ${treeStyles.nestedBranch}`}>
        {nodes.map((node) => (
          <FileRow
            key={node.path}
            node={node}
            current={node.path === current}
            open={expanded.has(node.path)}
            dropDisabled={
              node.path === draggedPath || (draggedPath !== undefined && node.path.startsWith(draggedPath + '/'))
            }
            setOpen={setOpen}
            actions={node.kind === 'directory' && createMenu(node.path)}
          >
            {expanded.has(node.path) && branch(node.path)}
          </FileRow>
        ))}
        {draft && (
          <li>
            <form
              className={styles.directoryForm}
              onSubmit={(event) => {
                event.preventDefault()
                try {
                  setFocusPath(onCreateDirectory(path, draft.name))
                  setDirectoryDraft(undefined)
                  setError('')
                } catch (failure) {
                  setError(formatError(failure, t))
                }
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setDirectoryDraft(undefined)
              }}
            >
              <input
                autoFocus
                required
                className={`${uiStyles.field} ${styles.directoryName}`}
                aria-label={t('directoryName')}
                placeholder={t('directoryName')}
                value={draft.name}
                onChange={(event) => setDirectoryDraft({ parent: path, name: event.currentTarget.value })}
              />
              <button className={uiStyles.quiet} aria-label={t('createEntry')}>
                ✓
              </button>
              <button
                type="button"
                className={uiStyles.quiet}
                aria-label={t('cancel')}
                onClick={() => setDirectoryDraft(undefined)}
              >
                ×
              </button>
            </form>
          </li>
        )}
      </ul>
    )
  }

  return (
    <DragDropProvider<TreeDragData>
      sensors={treeSensors}
      onDragStart={({ operation }) => {
        const id = operation.source?.id
        if (typeof id === 'string') setDraggedPath(id)
        setFocusPath(undefined)
        setError('')
      }}
      onDragEnd={({ canceled, operation }) => {
        setDraggedPath(undefined)
        const source = operation.source?.id
        const drop = operation.target?.data.drop
        if (canceled || typeof source !== 'string' || !drop) return
        try {
          const moved = onMove(source, { targetPath: drop.targetId, position: drop.position })
          if (moved === undefined) return
          const relocate = (path: string) =>
            path === source || path.startsWith(source + '/') ? moved + path.slice(source.length) : path
          setExpanded((previous) => new Set([...Array.from(previous, relocate), ...parentPaths(moved)]))
          setDirectoryDraft((draft) => draft && { ...draft, parent: relocate(draft.parent) })
          setFocusPath(moved)
        } catch (failure) {
          setError(formatError(failure, t))
        }
      }}
    >
      <div ref={container} data-file-tree="">
        <FileTreeRoot open={open} setOpen={setOpen} title={t('files')} actions={createMenu('')}/>
        {open && branch('')}
        {error && (
          <p role="alert" className={uiStyles.error}>
            {error}
          </p>
        )}
      </div>
      <TreeDragOverlay/>
    </DragDropProvider>
  )
}

function FileTreeRoot({
                        open,
                        setOpen,
                        title,
                        actions
                      }: {
  open: boolean
  setOpen(path: string, open: boolean): void
  title: string
  actions: ReactNode
}) {
  const target = useTreeDropTarget('', 'inside', !open)
  return (
    <CatalogHeading
      title={title}
      disclosure={{ open, toggle: () => setOpen('', !open) }}
      ref={target.ref}
      dropActive={target.isDropTarget}
    >
      {actions}
    </CatalogHeading>
  )
}

function FileRow({
                   node,
                   current,
                   open,
                   dropDisabled,
                   setOpen,
                   actions,
                   children
                 }: {
  node: FileTreeNode
  current: boolean
  open: boolean
  dropDisabled: boolean
  setOpen(path: string, open: boolean): void
  actions: ReactNode
  children: ReactNode
}) {
  const { path, name } = node
  const directory = node.kind === 'directory'
  const draggable = useDraggable<TreeDragData>({ id: path, data: { title: name } })
  const targets = useTreeRowDrop(path, dropDisabled, directory)
  useOpenOnDragHover(open, directory && targets.inside.isDropTarget, path, setOpen)

  return (
    <li>
      <div
        className={current ? `${treeStyles.row} ${treeStyles.currentRow}` : treeStyles.row}
        data-file-path={path}
        data-drag-source={draggable.isDragSource || undefined}
        data-drop-position={targets.position}
      >
        {node.kind === 'file' ? (
          <a
            ref={draggable.ref}
            className={`${treeStyles.entry} ${styles.fileLink}`}
            href={pageHref(node.entry.id)}
            title={path}
            aria-current={current ? 'page' : undefined}
            aria-keyshortcuts="Space"
            draggable={false}
          >
            {name}
          </a>
        ) : (
          <FolderButton
            ref={draggable.ref}
            name={name}
            title={path}
            open={open}
            hasAction={Boolean(actions)}
            toggle={() => setOpen(path, !open)}
          />
        )}
        {actions}
        <TreeDropZones targets={targets} allowInside={directory}/>
      </div>
      {children}
    </li>
  )
}

function CreateMenu({
                      className,
                      disabled,
                      file,
                      directory,
                      t
                    }: {
  className: string
  disabled: boolean
  file(): void
  directory(): void
  t: Translate
}) {
  const id = useId()
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={disabled}
        popoverTarget={id}
        aria-label={t('createEntry')}
        title={t('createEntry')}
      >
        <span aria-hidden="true">＋</span>
      </button>
      <div id={id} popover="auto" className={styles.createMenu}>
        <button
          type="button"
          className={`${uiStyles.quiet} ${styles.createOption}`}
          popoverTarget={id}
          popoverTargetAction="hide"
          onClick={file}
        >
          {t('createFile')}
        </button>
        <button
          type="button"
          className={`${uiStyles.quiet} ${styles.createOption}`}
          popoverTarget={id}
          popoverTargetAction="hide"
          onClick={directory}
        >
          {t('createDirectory')}
        </button>
      </div>
    </>
  )
}

function FolderButton({
                        name,
                        title,
                        open,
                        hasAction,
                        toggle,
                        ref
                      }: {
  name: string
  title?: string
  open: boolean
  hasAction: boolean
  toggle(): void
  ref?: Ref<HTMLButtonElement>
}) {
  return (
    <button
      ref={ref}
      type="button"
      className={hasAction ? `${styles.folder} ${treeStyles.entryWithAction}` : styles.folder}
      title={title}
      aria-expanded={open}
      aria-keyshortcuts={ref ? 'Space' : undefined}
      onClick={toggle}
    >
      <span className={styles.folderToggle} aria-hidden="true">
        {open ? '▾' : '▸'}
      </span>
      {name}
    </button>
  )
}

function parentPaths(path: string): string[] {
  let parent = fileParentPath(path)
  const paths = ['']
  while (parent) {
    paths.push(parent)
    parent = fileParentPath(parent)
  }
  return paths
}
