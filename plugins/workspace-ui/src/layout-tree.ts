import type { LiteWikiDocumentPath } from '@lite-wiki/document-organization/document-paths.ts'
import type {
  LiteWikiDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '@lite-wiki/document-organization/types.ts'
import { normalizeTitle } from '@lite-wiki/wiki-domain/wiki-content.ts'
import { getComponentRelativePath } from '@lite-wiki/wiki-domain/wiki-paths.ts'
import * as tree from '@zag-js/tree-view'
import type { TFunction } from 'i18next'
import type { SidebarTreeNode } from './layout.types.ts'

export function buildDocumentTreeCollection(
  documents: LiteWikiDocument[],
  t: TFunction,
): NonNullable<tree.Props<SidebarTreeNode>['collection']> {
  const rootNode: SidebarTreeNode = {
    value: '__root__',
    icon: 'folder',
    label: '__root__',
    children: [],
  }
  const nodeById = new Map<string, SidebarTreeNode>()

  for (const document of documents) {
    nodeById.set(document.id, {
      value: document.canonicalPath,
      icon: 'document',
      label: normalizeTitle(document.title) || t('untitledEntry'),
      children: [],
    })
  }

  for (const document of documents) {
    const node = nodeById.get(document.id)
    if (!node) {
      continue
    }

    const parentNode = document.parentId ? (nodeById.get(document.parentId) ?? null) : null

    if (parentNode) {
      parentNode.children = [...(parentNode.children ?? []), node]
      continue
    }

    rootNode.children = [...(rootNode.children ?? []), node]
  }

  return tree.collection({ rootNode })
}

export function buildComponentTreeData(
  components: LiteWikiUserComponentEntity[],
  styles: LiteWikiUserStyleEntity[],
): {
  collection: NonNullable<tree.Props<SidebarTreeNode>['collection']>
  parentByValue: Map<string, string | null>
} {
  const rootNode: SidebarTreeNode = {
    value: '__root__',
    icon: 'folder',
    label: '__root__',
    children: [],
  }
  const parentByValue = new Map<string, string | null>()
  const nodeByValue = new Map<string, SidebarTreeNode>([[rootNode.value, rootNode]])

  for (const component of [...components].sort((left, right) => left.path.localeCompare(right.path))) {
    const relativePath = getComponentRelativePath(component.path)
    const { pathSegments, parentValue } = ensureComponentTreeDirectories(
      relativePath,
      nodeByValue,
      parentByValue,
      rootNode.value,
    )

    const fileName = pathSegments.at(-1) ?? relativePath
    const leafNode: SidebarTreeNode = {
      value: component.path,
      icon: 'component',
      label: fileName,
    }
    nodeByValue.get(parentValue)?.children?.push(leafNode)
    parentByValue.set(component.path, parentValue === rootNode.value ? null : parentValue)
  }

  for (const style of [...styles].sort((left, right) => left.path.localeCompare(right.path))) {
    const relativePath = style.path.slice('lw://home/'.length)
    const { pathSegments, parentValue } = ensureComponentTreeDirectories(
      relativePath,
      nodeByValue,
      parentByValue,
      rootNode.value,
    )

    const fileName = pathSegments.at(-1) ?? relativePath
    const leafNode: SidebarTreeNode = {
      value: style.path,
      icon: 'style',
      label: fileName,
    }
    nodeByValue.get(parentValue)?.children?.push(leafNode)
    parentByValue.set(style.path, parentValue === rootNode.value ? null : parentValue)
  }

  sortSidebarTreeChildren(rootNode)

  return {
    collection: tree.collection({ rootNode }),
    parentByValue,
  }
}

export function collectDocumentAncestorPaths(
  path: LiteWikiDocumentPath,
  documents: LiteWikiDocument[],
): LiteWikiDocumentPath[] {
  const ancestorPaths: LiteWikiDocumentPath[] = []
  const visitedPaths = new Set<LiteWikiDocumentPath>()
  const documentsByPath = new Map(documents.map((document) => [document.canonicalPath, document] as const))
  const documentsById = new Map(documents.map((document) => [document.id, document] as const))
  let currentPath = path

  while (!visitedPaths.has(currentPath)) {
    visitedPaths.add(currentPath)
    const currentDocument = documentsByPath.get(currentPath)
    if (!currentDocument?.parentId) {
      break
    }

    const parentDocument = documentsById.get(currentDocument.parentId)
    if (!parentDocument) {
      break
    }

    ancestorPaths.unshift(parentDocument.canonicalPath)
    currentPath = parentDocument.canonicalPath
  }

  return ancestorPaths
}

export function collectTreeAncestorValues(value: string, parentByValue: Map<string, string | null>): string[] {
  const ancestorValues: string[] = []
  const visitedValues = new Set<string>()
  let currentValue: string | null = value

  while (currentValue && !visitedValues.has(currentValue)) {
    visitedValues.add(currentValue)
    const parentValue: string | null = parentByValue.get(currentValue) ?? null
    if (!parentValue) {
      break
    }

    ancestorValues.unshift(parentValue)
    currentValue = parentValue
  }

  return ancestorValues
}

function ensureComponentTreeDirectories(
  relativePath: string,
  nodeByValue: Map<string, SidebarTreeNode>,
  parentByValue: Map<string, string | null>,
  rootValue: string,
): {
  parentValue: string
  pathSegments: string[]
} {
  const pathSegments = relativePath.split('/').filter(Boolean)
  let parentValue = rootValue
  let currentDirectoryPath = ''

  for (const segment of pathSegments.slice(0, -1)) {
    currentDirectoryPath = currentDirectoryPath ? `${currentDirectoryPath}/${segment}` : segment
    const value = `__component_dir__:${currentDirectoryPath}`
    const existingNode = nodeByValue.get(value)

    if (!existingNode) {
      const nextNode: SidebarTreeNode = {
        value,
        icon: 'folder',
        label: segment,
        children: [],
      }
      nodeByValue.set(value, nextNode)
      nodeByValue.get(parentValue)?.children?.push(nextNode)
      parentByValue.set(value, parentValue === rootValue ? null : parentValue)
    }

    parentValue = value
  }

  return { parentValue, pathSegments }
}

function sortSidebarTreeChildren(node: SidebarTreeNode) {
  if (!node.children?.length) {
    return
  }

  node.children.sort((left, right) => {
    const leftRank = left.icon === 'folder' ? 0 : 1
    const rightRank = right.icon === 'folder' ? 0 : 1
    return leftRank - rightRank || left.label.localeCompare(right.label)
  })

  for (const childNode of node.children) {
    sortSidebarTreeChildren(childNode)
  }
}
