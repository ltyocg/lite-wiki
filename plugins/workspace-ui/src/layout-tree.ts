import type {
  LiteWikiDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity
} from '@lite-wiki/wiki-domain/helpers'
import { getComponentRelativePath, normalizeTitle, parseComponentReference } from '@lite-wiki/wiki-domain/helpers'
import * as tree from '@zag-js/tree-view'
import type { TFunction } from 'i18next'

export type SidebarTreeNode = {
  children?: SidebarTreeNode[]
  icon: 'component' | 'document' | 'folder' | 'style'
  label: string
  value: string
}

export function buildDocumentTreeCollection(
  documents: LiteWikiDocument[],
  t: TFunction
): NonNullable<tree.Props<SidebarTreeNode>['collection']> {
  const rootNode: SidebarTreeNode = {
    value: '__root__',
    icon: 'folder',
    label: '__root__',
    children: []
  }
  const nodeById = new Map<string, SidebarTreeNode>()

  for (const document of documents) {
    nodeById.set(document.id, {
      value: document.canonicalPath,
      icon: 'document',
      label: normalizeTitle(document.title) || t('untitledEntry'),
      children: []
    })
  }

  for (const document of documents) {
    const node = nodeById.get(document.id)
    if (!node) {
      continue
    }

    const parentNode = document.parentId ? (nodeById.get(document.parentId) ?? null) : null

    const parent = parentNode ?? rootNode
    // 树节点是本次构建的新对象，可以直接追加；不修改输入文档。
    parent.children ??= []
    parent.children.push(node)
  }

  return tree.collection({ rootNode })
}

export function buildComponentTreeData(
  components: LiteWikiUserComponentEntity[],
  styles: LiteWikiUserStyleEntity[]
): {
  collection: NonNullable<tree.Props<SidebarTreeNode>['collection']>
  parentByValue: Map<string, string | null>
} {
  const rootNode: SidebarTreeNode = {
    value: '__root__',
    icon: 'folder',
    label: '__root__',
    children: []
  }
  const parentByValue = new Map<string, string | null>()
  const nodeByValue = new Map<string, SidebarTreeNode>([[rootNode.value, rootNode]])

  for (const component of components.toSorted((left, right) => left.path.localeCompare(right.path))) {
    const relativePath = getComponentRelativePath(component.path)
    const { pathSegments, parentValue } = ensureComponentTreeDirectories(
      relativePath,
      nodeByValue,
      parentByValue,
      rootNode.value
    )

    const fileName = pathSegments.at(-1) ?? relativePath
    const leafNode: SidebarTreeNode = {
      value: component.path,
      icon: 'component',
      label: fileName
    }
    nodeByValue.get(parentValue)?.children?.push(leafNode)
    parentByValue.set(component.path, parentValue === rootNode.value ? null : parentValue)
  }

  for (const style of styles.toSorted((left, right) => left.path.localeCompare(right.path))) {
    const relativePath = style.path
    const { pathSegments, parentValue } = ensureComponentTreeDirectories(
      relativePath,
      nodeByValue,
      parentByValue,
      rootNode.value
    )

    const fileName = pathSegments.at(-1) ?? relativePath
    const leafNode: SidebarTreeNode = {
      value: style.path,
      icon: 'style',
      label: fileName
    }
    nodeByValue.get(parentValue)?.children?.push(leafNode)
    parentByValue.set(style.path, parentValue === rootNode.value ? null : parentValue)
  }

  sortSidebarTreeChildren(rootNode)

  return {
    collection: tree.collection({ rootNode }),
    parentByValue
  }
}

/** 按从根到直接父级的顺序遍历文档祖先路径；带环状引用保护。 */
export function* iterateDocumentAncestorPaths(path: string, documents: LiteWikiDocument[]): Generator<string> {
  const documentsByPath = new Map(documents.map((document) => [document.canonicalPath, document] as const))
  const documentsById = new Map(documents.map((document) => [document.id, document] as const))
  const visitedPaths = new Set<string>()

  function* walk(currentPath: string): Generator<string> {
    if (visitedPaths.has(currentPath)) return
    visitedPaths.add(currentPath)
    const currentDocument = documentsByPath.get(currentPath)
    const parentDocument = currentDocument?.parentId ? documentsById.get(currentDocument.parentId) : undefined
    if (!parentDocument) return
    yield* walk(parentDocument.canonicalPath)
    yield parentDocument.canonicalPath
  }

  yield* walk(path)
}

/** 按从根到直接父级的顺序遍历树节点祖先值；带环状引用保护。 */
export function* iterateTreeAncestorValues(
  value: string,
  parentByValue: Map<string, string | null>
): Generator<string> {
  const visitedValues = new Set<string>()

  function* walk(currentValue: string): Generator<string> {
    if (visitedValues.has(currentValue)) return
    visitedValues.add(currentValue)
    const parentValue: string | null = parentByValue.get(currentValue) ?? null
    if (!parentValue) return
    yield* walk(parentValue)
    yield parentValue
  }

  yield* walk(value)
}

/** 从树节点解析组件创建目录：目录节点取目录路径，文件节点取父目录。 */
export function getComponentCreateDirectory(node: SidebarTreeNode): string {
  if (node.value.startsWith('__component_dir__:')) {
    return node.value.slice('__component_dir__:'.length)
  }

  if (parseComponentReference(node.value)) {
    return getRelativeDirectory(getComponentRelativePath(node.value))
  }

  return ''
}

function getRelativeDirectory(relativePath: string): string {
  const pathSegments = relativePath.split('/').filter(Boolean)
  pathSegments.pop()
  return pathSegments.join('/')
}

function ensureComponentTreeDirectories(
  relativePath: string,
  nodeByValue: Map<string, SidebarTreeNode>,
  parentByValue: Map<string, string | null>,
  rootValue: string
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
        children: []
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
