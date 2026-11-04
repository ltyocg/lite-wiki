import type {
  LiteWikiDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity
} from '@lite-wiki/wiki-domain/helpers'
import { normalizeProps, useMachine } from '@zag-js/react'
import * as tree from '@zag-js/tree-view'
import type { TFunction } from 'i18next'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  buildComponentTreeData,
  buildDocumentTreeCollection,
  iterateDocumentAncestorPaths,
  iterateTreeAncestorValues,
  type SidebarTreeNode
} from './layout-tree.ts'

const noTreeFocusValue = '__lite-wiki:no-tree-focus__'

export type SidebarTreeModel = {
  api: tree.Api
  nodes: SidebarTreeNode[]
}

type SidebarTreeViewOptions = {
  activeValue: string | null
  ancestorValues: readonly string[]
  collection: NonNullable<tree.Props<SidebarTreeNode>['collection']>
  label: string
  onOpen(value: string): void
}

/** 单棵侧栏树的展开、焦点与选中状态；活动节点变化时自动展开其祖先。 */
function useSidebarTreeView(options: SidebarTreeViewOptions): SidebarTreeModel {
  const { activeValue, ancestorValues, collection, label, onOpen } = options
  const treeId = useId()
  const [expandedPaths, setExpandedPaths] = useState<string[]>(() => collection.getBranchValues())
  const [focusedValue, setFocusedValue] = useState<string>(() => activeValue ?? noTreeFocusValue)
  const previousActiveValueRef = useRef<string | null>(null)

  useEffect(() => {
    if (activeValue === previousActiveValueRef.current) {
      return
    }

    previousActiveValueRef.current = activeValue
    const branchValues = new Set(collection.getBranchValues())

    setExpandedPaths((currentPaths) => {
      const nextPaths = currentPaths.filter((path) => branchValues.has(path))

      for (const path of ancestorValues) {
        if (branchValues.has(path) && !nextPaths.includes(path)) {
          nextPaths.push(path)
        }
      }

      return nextPaths
    })
  }, [activeValue, ancestorValues, collection])

  useEffect(() => {
    setFocusedValue(activeValue ?? noTreeFocusValue)
  }, [activeValue])

  const api = tree.connect(
    useMachine(tree.machine, {
      id: treeId,
      collection,
      expandOnClick: false,
      expandedValue: expandedPaths,
      focusedValue,
      selectedValue: activeValue ? [activeValue] : [],
      onExpandedChange: ({ expandedValue }) => setExpandedPaths(expandedValue),
      onFocusChange: ({ focusedValue }) => setFocusedValue(focusedValue ?? noTreeFocusValue),
      onSelectionChange: ({ selectedValue }) => {
        const nextPath = selectedValue[0] as string | undefined
        if (!nextPath || nextPath === activeValue) {
          return
        }

        onOpen(nextPath)
      },
      translations: {
        treeLabel: label
      }
    }),
    normalizeProps
  )
  const nodes = collection.getNodeChildren(collection.rootNode) as SidebarTreeNode[]

  return { api, nodes }
}

export function useDocumentSidebarTree(options: {
  activeValue: string | null
  documents: LiteWikiDocument[]
  onOpen(value: string): void
  t: TFunction
}): SidebarTreeModel {
  const collection = useMemo(
    () => buildDocumentTreeCollection(options.documents, options.t),
    [options.documents, options.t]
  )
  const ancestorValues = useMemo(
    () => (options.activeValue ? [...iterateDocumentAncestorPaths(options.activeValue, options.documents)] : []),
    [options.activeValue, options.documents]
  )

  return useSidebarTreeView({
    activeValue: options.activeValue,
    ancestorValues,
    collection,
    label: options.t('documentsLabel'),
    onOpen: options.onOpen
  })
}

export function useComponentSidebarTree(options: {
  activeValue: string | null
  components: LiteWikiUserComponentEntity[]
  onOpen(value: string): void
  styles: LiteWikiUserStyleEntity[]
  t: TFunction
}): SidebarTreeModel {
  const treeData = useMemo(
    () => buildComponentTreeData(options.components, options.styles),
    [options.components, options.styles]
  )
  const ancestorValues = useMemo(
    () => (options.activeValue ? [...iterateTreeAncestorValues(options.activeValue, treeData.parentByValue)] : []),
    [options.activeValue, treeData]
  )

  return useSidebarTreeView({
    activeValue: options.activeValue,
    ancestorValues,
    collection: treeData.collection,
    label: options.t('componentsLabel'),
    onOpen: options.onOpen
  })
}
