import type { StoreReader, StoreWriter } from '@lite-wiki/core'
import { createWikiDomainError } from './domain-errors.ts'
import { updateEntities } from './entity-updates.ts'
import { type LiteWikiDirectory, type LiteWikiFile, writeComponentDirectory } from './local-store.ts'
import { renameComponentResourceReferences } from './resource-rename.ts'
import { createComponentResourceId, createDirectoryPath } from './wiki-paths.ts'
import { readWikiContent, type WikiContent } from './wiki-storage.ts'

type FileTreeEntry = LiteWikiFile | LiteWikiDirectory
type DirectoryNode = { kind: 'directory'; path: string; name: string; entry?: LiteWikiDirectory }
export type FileTreeNode = DirectoryNode | { kind: 'file'; path: string; name: string; entry: LiteWikiFile }
export type FileDropTarget = { targetPath: string; position: 'before' | 'inside' | 'after' }

export function fileParentPath(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')))
}

export function buildFileTree(entries: readonly FileTreeEntry[], locale?: string): Map<string, FileTreeNode[]> {
  const branches = new Map<string, FileTreeNode[]>([['', []]])
  const directories = new Map<string, DirectoryNode>()
  const ordered = entries.toSorted(
    (a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.path.localeCompare(b.path, locale)
  )

  const ensureDirectory = (parent: string, name: string) => {
    const path = joinFilePath(parent, name)
    let node = directories.get(path)
    if (!node) {
      node = { kind: 'directory', path, name }
      directories.set(path, node)
      branches.get(parent)!.push(node)
      branches.set(path, [])
    }
    return node
  }

  for (const entry of ordered) {
    let parent = ''
    const segments = entry.path.split('/')
    const name = segments.pop()!
    for (const segment of segments) parent = ensureDirectory(parent, segment).path
    if (entry.kind === 'directory') ensureDirectory(parent, name).entry = entry
    else branches.get(parent)!.push({ kind: 'file', path: entry.path, name, entry })
  }
  return branches
}

export function createFileTreeDirectory(store: StoreReader & StoreWriter, parent: string, name: string): string {
  if (name.includes('/')) throw createWikiDomainError('Enter a single directory name.', 'directoryNameInvalid')
  const path = createDirectoryPath(joinFilePath(parent, name.trim()))
  const id = createComponentResourceId(path)
  const { userComponents, userStyles, userDirectories } = readWikiContent(store.listResources())
  const tree = buildFileTree([...userComponents, ...userStyles, ...userDirectories])
  if (!tree.has(parent)) throw createWikiDomainError('The parent directory is missing.', 'directoryMissing')
  if (store.get(id) || tree.has(path)) {
    throw createWikiDomainError('The destination already contains an entry with this name.', 'fileMoveConflict', {
      title: name
    })
  }
  const now = new Date().toISOString()
  writeComponentDirectory(store, { kind: 'directory', id, path, createdAt: now, updatedAt: now })
  return path
}

export function moveFileInWorkspace({
  wiki,
  sourcePath,
  drop,
  locale,
  updatedAt
}: {
  wiki: WikiContent
  sourcePath: string
  drop: FileDropTarget
  locale?: string
  updatedAt: string
}): { wiki: WikiContent; movedPath: string; pathChanges: Map<string, string> } | null {
  const { targetPath, position } = drop
  if (sourcePath === targetPath) return null
  const destination = position === 'inside' ? targetPath : fileParentPath(targetPath)
  if (destination === sourcePath || destination.startsWith(sourcePath + '/')) return null

  const tree = buildFileTree([...wiki.userComponents, ...wiki.userStyles, ...wiki.userDirectories], locale)
  const from = tree.get(fileParentPath(sourcePath))
  const to = tree.get(destination)
  if (!from || !to) return null
  const sourceIndex = from.findIndex(({ path }) => path === sourcePath)
  if (sourceIndex < 0) return null
  const source = from[sourceIndex]
  const movedPath = joinFilePath(destination, source.name)
  if (sourcePath !== movedPath && to.some(({ name }) => name === source.name)) {
    throw createWikiDomainError('The destination already contains an entry with this name.', 'fileMoveConflict', {
      title: source.name
    })
  }
  from.splice(sourceIndex, 1)
  const targetIndex = position === 'inside' ? to.length : to.findIndex(({ path }) => path === targetPath)
  if (targetIndex < 0) return null
  const insertionIndex = targetIndex + (position === 'after' ? 1 : 0)
  if (from === to && sourceIndex === insertionIndex) return null
  to.splice(insertionIndex, 0, source)

  // 保存深度优先顺序。未单独创建的目录随其首个条目排序。
  const positions = new Map<string, number>()
  const pathChanges = new Map<string, string>()
  const visit = (branch: string, parent: string) => {
    for (const node of tree.get(branch)!) {
      const path = joinFilePath(parent, node.name)
      if (node.entry) {
        positions.set(node.path, positions.size)
        if (path !== node.path) pathChanges.set(node.path, path)
      }
      if (node.kind === 'directory') visit(node.path, path)
    }
  }
  visit('', '')

  const relocate = <T extends FileTreeEntry>(entry: T): T => {
    const path = pathChanges.get(entry.path)
    const order = positions.get(entry.path)!
    if (!path && entry.order === order) return entry
    if (path && entry.kind === 'directory') createDirectoryPath(path)
    return {
      ...entry,
      order,
      ...(path
        ? { path, ...('title' in entry ? { title: path } : {}), id: createComponentResourceId(path), updatedAt }
        : {})
    }
  }

  const userStyles = updateEntities(wiki.userStyles, relocate)
  const userComponents = updateEntities(wiki.userComponents, relocate)
  const userDirectories = wiki.userDirectories.map(relocate)
  const references = renameComponentResourceReferences({ documents: wiki.documents, userComponents, pathChanges })
  return { wiki: { ...references, userStyles, userDirectories }, movedPath, pathChanges }
}

function joinFilePath(parent: string, name: string): string {
  return parent ? parent + '/' + name : name
}
