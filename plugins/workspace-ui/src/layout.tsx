import {
  applicationRuntimeContext,
  type ApplicationShellContext,
  isTextMimeType,
  localization,
  type Resource,
  type ResourceQuery,
  type ResourceStore,
  saveApplicationHtml,
  type StoreReader,
} from '@lite-wiki/core'
import { documentOrganizationServices } from '@lite-wiki/document-organization/api'
import { parseDocumentReference } from '@lite-wiki/document-organization/document-paths.ts'
import { type PreviewProvider, previewProviderContributionKey } from '@lite-wiki/preview/api'
import { isMdxPreviewErrorBoundary } from '@lite-wiki/preview/preview-error-boundary-registry.ts'
import { getReactRefresh } from '@lite-wiki/react-refresh-transform/api'
import { type OpenDocumentEvent, openDocumentEventName, wikiDomainServices } from '@lite-wiki/wiki-domain/api'
import type { LiteWikiUserComponentContentType } from '@lite-wiki/wiki-domain/types.ts'
import {
  countCharacters,
  getComponentContentTypeExtension,
  getContentTypeLabel,
  getEditorPlaceholder,
} from '@lite-wiki/wiki-domain/wiki-content.ts'
import { getComponentRelativePath, parseComponentReference } from '@lite-wiki/wiki-domain/wiki-paths.ts'
import * as editable from '@zag-js/editable'
import { normalizeProps, useMachine } from '@zag-js/react'
import * as select from '@zag-js/select'
import * as tree from '@zag-js/tree-view'
import { Component, FileCode2, FileText, Folder, HardDrive, Type } from 'lucide-react'
import { StrictMode, useEffect, useEffectEvent, useId, useMemo, useReducer, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { initReactI18next, useTranslation } from 'react-i18next'
import LayoutSidebar, { type SidebarTreeModeOption } from './components/LayoutSidebar.tsx'
import LayoutWorkspace, {
  type ComponentFileTypeOption,
  type DocumentParentOption,
  type WorkspaceTab,
} from './components/LayoutWorkspace.tsx'
import { ensureDocumentStyles } from './document-styles.ts'
import { type WorkspaceUiActions, workspaceUiActionsContributionKey } from './index.ts'
import {
  buildEditorState,
  buildPreviewWorkspace,
  canLeaveCurrentEditor,
  createNewEditorState,
  createPageSnapshotSignature,
  findEntityByPath,
  getDraftComponentPath,
  getEditorDisplayTitle,
  isEditorDirty,
} from './layout-helpers.ts'
import {
  buildComponentTreeData,
  buildDocumentTreeCollection,
  iterateDocumentAncestorPaths,
  iterateTreeAncestorValues,
  type SidebarTreeNode,
} from './layout-tree.ts'
import classes from './layout.module.css'
import type { WorkspaceDomainServices } from './workspace-commands.ts'
import { type WorkspaceAction, workspaceReducer } from './workspace-reducer.ts'
import { getActiveDraft, getActiveEntity, getEntityMap, getEntityPath } from './workspace-selectors.ts'
import { createWorkspaceState, type WorkspaceSidebarMode, type WorkspaceState } from './workspace-state.ts'

const noTreeFocusValue = '__lite-wiki:no-tree-focus__'

type RootLayoutProps = {
  host: ApplicationShellContext['host']
  previewProvider: PreviewProvider
  resourceStore: ResourceStore
  resources: readonly Resource[]
  domain: WorkspaceDomainServices
  workspaceUi: WorkspaceUiActions
  session: { read(): WorkspaceState | undefined; save(workspace: WorkspaceState): void }
}

export default async function mountWorkspaceUi(context: ApplicationShellContext): Promise<void> {
  const domain: WorkspaceDomainServices = { ...wikiDomainServices, ...documentOrganizationServices }
  const workspaceUi = context.host.contributions.get<WorkspaceUiActions>(workspaceUiActionsContributionKey)
  if (!workspaceUi) throw new Error('未找到 Workspace UI 插件服务。')
  const previewProvider = context.host.contributions.get<PreviewProvider>(previewProviderContributionKey)
  if (!previewProvider) throw new Error('未找到 Preview Provider 插件服务。')
  const { resourceStore } = applicationRuntimeContext

  const resources = documentOrganizationServices.readWorkspaceResources(resourceStore)
  initReactI18next.init(localization)
  const components = listTextResources(resourceStore, { prefix: '$:/plugins/' })

  const updateDocumentTitle = () => {
    document.title = localization.t('appTitle', { ns: '@lite-wiki/workspace-ui' })
  }

  updateDocumentTitle()
  localization.on('languageChanged', updateDocumentTitle)
  context.signal.addEventListener('abort', () => localization.off('languageChanged', updateDocumentTitle), {
    once: true,
  })
  ensureDocumentStyles()

  let rootState = context.state.reactRoot as { root: Root; createRoot: typeof createRoot } | undefined
  if (rootState && rootState.createRoot !== createRoot) {
    rootState.root.unmount()
    rootState = undefined
  }
  const root =
    rootState?.root ??
    createRoot(document.createElement('div'), {
      onCaughtError(error, errorInfo) {
        if (isMdxPreviewErrorBoundary(errorInfo.errorBoundary)) return
        console.error(error)
      },
    })
  context.state.reactRoot = { root, createRoot }
  context.lifecycle.onDispose(() => {
    if ((context.state.reactRoot as { root: Root } | undefined)?.root === root) {
      root.unmount()
      delete context.state.reactRoot
    }
  })
  getReactRefresh().perform()
  flushSync(() =>
    root.render(
      <StrictMode>
        {createPortal(
          <RootLayout
            host={context.host}
            previewProvider={previewProvider}
            resourceStore={resourceStore}
            resources={resources}
            domain={domain}
            workspaceUi={workspaceUi}
            session={{
              read: () => context.state.workspace as WorkspaceState | undefined,
              save: (workspace) => {
                context.state.workspace = workspace
              },
            }}
          />,
          document.body,
        )}
      </StrictMode>,
    ),
  )

  console.info(
    localization.t('runtimeIndexSummary', {
      ns: '@lite-wiki/workspace-ui',
      count: components.length,
      defaultValue: `The LiteWiki component workspace currently has ${components.length} loaded components.`
    })
  )
}

function RootLayout({
                      host,
                      previewProvider,
                      resourceStore,
                      resources,
                      domain,
                      workspaceUi,
                      session,
                    }: RootLayoutProps) {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  const [workspace, dispatch] = useReducer(workspaceReducer, null, () => {
    const savedWorkspace = session.read()
    if (savedWorkspace) return savedWorkspace
    const initialWorkspace = domain.createInitialWorkspace(resources)
    const initialEntity =
      findEntityByPath(
        initialWorkspace.activeEntityPath,
        initialWorkspace.documents,
        initialWorkspace.userComponents,
        initialWorkspace.userStyles
      ) ??
      initialWorkspace.documents[0] ??
      initialWorkspace.userComponents[0] ??
      initialWorkspace.userStyles[0] ??
      null
    const initialEditorState = initialEntity
      ? buildEditorState(initialEntity)
      : createNewEditorState({
          id: domain.createDocumentId(),
          kind: 'document',
          t
        })

    return createWorkspaceState({
      activeEntityPath: initialWorkspace.activeEntityPath,
      documents: initialWorkspace.documents,
      editorState: initialEditorState,
      isEditing: initialEntity === null,
      openTabs: initialWorkspace.openEntityPaths,
      savedPageSignature: createPageSnapshotSignature({
        documents: initialWorkspace.documents,
        userComponents: initialWorkspace.userComponents,
        userStyles: initialWorkspace.userStyles,
        varFiles: listTextResources(resourceStore, { resourceType: 'variable' })
      }),
      sidebarTreeMode:
        initialWorkspace.userComponents.some((component) => component.path === initialWorkspace.activeEntityPath) ||
        initialWorkspace.userStyles.some((style) => style.path === initialWorkspace.activeEntityPath)
          ? 'components'
          : 'documents',
      userComponents: initialWorkspace.userComponents,
      userStyles: initialWorkspace.userStyles
    })
  })
  // React 每次提交之后保存完整草稿和导航状态，Shell 重挂载时按原状态恢复。
  useEffect(() => {
    session.save(workspace)
  }, [session, workspace])
  const { documents, userComponents, userStyles } = workspace.domain
  const { activeEntityPath } = workspace.session
  const editorState = getActiveDraft(workspace)
  const { isEditing, sidebarTreeMode } = workspace.session.navigatorState
  const { componentPreviewRequirement } = workspace.preview
  const savedPageSignature = workspace.persistence.savedPageSignature
  const { varFilesVersion } = workspace.persistence
  const varFiles = useMemo(() => {
    // varFilesVersion 是资源 Store 变量变更后的缓存失效标记；读取它确保 memo 在变量变化时重新计算。
    void varFilesVersion
    return listTextResources(resourceStore, { resourceType: 'variable' })
  }, [resourceStore, varFilesVersion])
  const entityMap = useMemo(() => {
    return getEntityMap(workspace)
  }, [workspace])

  const activeEntity = getActiveEntity(workspace)
  const isDirty = isEditorDirty(editorState, activeEntity)
  const draftComponentPath = editorState.kind === 'component' ? getDraftComponentPath(editorState, t) : null
  const componentExtension =
    editorState.kind === 'component'
      ? getComponentContentTypeExtension(editorState.contentType as LiteWikiUserComponentContentType)
      : null
  const currentPageSignature = useMemo(
    () =>
      createPageSnapshotSignature({
        documents,
        userComponents,
        userStyles,
        varFiles
      }),
    [documents, userComponents, userStyles, varFiles]
  )
  const hasPageChanges = isDirty || currentPageSignature !== savedPageSignature

  useEffect(() => {
    if (isDirty || currentPageSignature === savedPageSignature) return
    dispatch({ signature: currentPageSignature, type: 'persistence/saved' })
  }, [currentPageSignature, isDirty, savedPageSignature])

  const previewWorkspace = useMemo(
    () => buildPreviewWorkspace(documents, userComponents, userStyles, editorState, t),
    [documents, editorState, t, userComponents, userStyles]
  )
  const sidebarDocuments = previewWorkspace.documents
  const sidebarDocumentsByPath = useMemo(
    () => new Map(sidebarDocuments.map((document) => [document.canonicalPath, document] as const)),
    [sidebarDocuments]
  )
  const sidebarUserComponents = previewWorkspace.userComponents
  const sidebarUserStyles = previewWorkspace.userStyles
  const documentParentOptions = useMemo<DocumentParentOption[]>(() => {
    if (editorState.kind !== 'document') return []

    const descendantIds = domain.getDocumentDescendantIds(documents, editorState.id)
    return [
      { id: null, label: t('documentRootLabel') },
      ...documents
        .filter((document) => document.id !== editorState.id && !descendantIds.has(document.id))
        .toSorted((left, right) => left.canonicalPath.localeCompare(right.canonicalPath))
        .map((document) => ({ id: document.id, label: document.canonicalPath }))
    ]
  }, [documents, editorState.id, editorState.kind, t, domain])
  const sidebarComponentTreePaths = useMemo<Set<string>>(
    () => new Set([...sidebarUserComponents, ...sidebarUserStyles].map((entity) => entity.path)),
    [sidebarUserComponents, sidebarUserStyles]
  )
  const characterCountLabel = t('characterCount', { count: countCharacters(editorState.source) })
  const currentTitle = getEditorDisplayTitle(editorState, t)
  const currentEntityKindLabel =
    editorState.kind === 'component'
      ? t('entityKindComponent')
      : editorState.kind === 'style'
        ? t('entityKindStyle')
        : t('entityKindDocument')
  const currentEntitySourceLabel = activeEntity?.system ? t('systemEntity') : t('localEntity')
  const titleEditableId = useId()
  const documentTreeId = useId()
  const componentTreeId = useId()
  const componentFileTypeSelectId = useId()
  const sidebarTreeSelectId = useId()
  const titleEditable = editable.connect(
    useMachine(editable.machine, {
      id: titleEditableId,
      activationMode: 'none',
      edit: true,
      selectOnFocus: false,
      submitMode: 'none',
      value: editorState.title,
      onValueChange: ({ value }) => dispatch({ patch: { title: value }, type: 'editor/update' })
    }),
    normalizeProps
  )
  const documentTreeCollection = useMemo(() => buildDocumentTreeCollection(sidebarDocuments, t), [sidebarDocuments, t])
  const componentTreeData = useMemo(
    () => buildComponentTreeData(sidebarUserComponents, sidebarUserStyles),
    [sidebarUserComponents, sidebarUserStyles]
  )
  const sidebarTreeModeOptions = useMemo<SidebarTreeModeOption[]>(
    () => [
      { label: t('documentsLabel'), value: 'documents' },
      { label: t('componentsLabel'), value: 'components' }
    ],
    [t]
  )
  const sidebarTreeModeCollection = useMemo(
    () =>
      select.collection<SidebarTreeModeOption>({
        items: sidebarTreeModeOptions,
        itemToString: (item) => item.label,
        itemToValue: (item) => item.value
      }),
    [sidebarTreeModeOptions]
  )
  const componentFileTypeOptions = useMemo<ComponentFileTypeOption[]>(
    () => [
      { label: getContentTypeLabel(t, 'text/tsx'), value: 'text/tsx' },
      { label: getContentTypeLabel(t, 'text/jsx'), value: 'text/jsx' }
    ],
    [t]
  )
  const componentFileTypeCollection = useMemo(
    () =>
      select.collection<ComponentFileTypeOption>({
        items: componentFileTypeOptions,
        itemToString: (item) => item.label,
        itemToValue: (item) => item.value
      }),
    [componentFileTypeOptions]
  )
  const currentSidebarTreeModeOption =
    sidebarTreeModeOptions.find((item) => item.value === sidebarTreeMode) ?? sidebarTreeModeOptions[0]
  const currentComponentFileTypeOption =
    componentFileTypeOptions.find(
      (item) => item.value === (editorState.contentType as LiteWikiUserComponentContentType)
    ) ?? componentFileTypeOptions[0]
  const [expandedDocumentPaths, setExpandedDocumentPaths] = useState<string[]>(() =>
    documentTreeCollection.getBranchValues()
  )
  const [expandedComponentPaths, setExpandedComponentPaths] = useState<string[]>(() =>
    componentTreeData.collection.getBranchValues()
  )
  const [documentTreeFocusedValue, setDocumentTreeFocusedValue] = useState<string>(() =>
    activeEntityPath && documents.some((document) => document.canonicalPath === activeEntityPath)
      ? activeEntityPath
      : noTreeFocusValue
  )
  const [componentTreeFocusedValue, setComponentTreeFocusedValue] = useState<string>(() =>
    activeEntityPath &&
    (userComponents.some((component) => component.path === activeEntityPath) ||
      userStyles.some((style) => style.path === activeEntityPath))
      ? activeEntityPath
      : noTreeFocusValue
  )
  const previousActiveDocumentPathRef = useRef<string | null>(null)
  const previousActiveComponentPathRef = useRef<string | null>(null)
  const CurrentEntityIcon =
    editorState.kind === 'component' ? Component : editorState.kind === 'style' ? FileCode2 : FileText
  const workspaceStatusLabel = hasPageChanges ? t('workspaceDirty') : t('workspaceReady')
  const pageMetaItems = [
    {
      key: 'entity-kind',
      icon: CurrentEntityIcon,
      label: currentEntityKindLabel
    },
    {
      key: 'content-type',
      icon: FileCode2,
      label: getContentTypeLabel(t, editorState.contentType)
    },
    {
      key: 'path',
      icon: Folder,
      label: draftComponentPath ?? editorState.path
    },
    {
      key: 'source',
      icon: HardDrive,
      label: currentEntitySourceLabel
    },
    {
      key: 'character-count',
      icon: Type,
      label: characterCountLabel
    }
  ]
  const workspaceTabs = useMemo<WorkspaceTab[]>(
    () =>
      workspace.session.openTabs.map((path) => ({
        active: path === activeEntityPath,
        label: path === activeEntityPath ? currentTitle : (entityMap.get(path)?.title ?? path),
        path
      })),
    [activeEntityPath, currentTitle, entityMap, workspace.session.openTabs]
  )

  useEffect(() => {
    const controller = new AbortController()
    resourceStore.subscribe({ resourceType: 'variable' }, () => dispatch({ type: 'runtime/variables-changed' }), {
      signal: controller.signal
    })
    return () => controller.abort()
  }, [resourceStore])

  const syncWorkspaceState = (
    nextDocuments: typeof documents,
    nextUserComponents: typeof userComponents,
    nextUserStyles: typeof userStyles
  ): string => {
    const nextVarFiles = listTextResources(resourceStore, { resourceType: 'variable' })
    domain.syncWorkspaceResources(resourceStore, {
      documents: nextDocuments,
      userComponents: nextUserComponents,
      userStyles: nextUserStyles,
      varFiles: nextVarFiles
    })
    return createPageSnapshotSignature({
      documents: nextDocuments,
      userComponents: nextUserComponents,
      userStyles: nextUserStyles,
      varFiles: nextVarFiles
    })
  }

  const commitWorkspaceAction = (action: WorkspaceAction): void => {
    if (action.type === 'entity/commit') {
      const signature = syncWorkspaceState(action.documents, action.userComponents, action.userStyles)
      dispatch(action)
      dispatch({ signature, type: 'persistence/saved' })
      return
    }

    dispatch(action)
  }

  const autoSaveEditor = useEffectEvent(() => {
    const result = workspaceUi.commitEditorDraft(workspace, t, undefined, { keepEditing: true })
    if (result?.action) commitWorkspaceAction(result.action)
  })

  useEffect(() => {
    if (!isDirty) return

    const timer = window.setTimeout(autoSaveEditor, 250)
    return () => window.clearTimeout(timer)
  }, [editorState, isDirty, workspace])

  useEffect(() => {
    if (activeEntityPath === editorState.path && editorState.mode === 'new') {
      return
    }

    if (!activeEntityPath) {
      const fallbackEntity = documents[0] ?? userComponents[0] ?? userStyles[0] ?? null
      if (fallbackEntity) {
        const fallbackPath = getEntityPath(fallbackEntity)
        dispatch({
          activeEntityPath: fallbackPath,
          sidebarTreeMode: fallbackEntity.kind === 'document' ? 'documents' : 'components',
          type: 'session/open-existing'
        })
      } else {
        const result = workspaceUi.createDocumentDraft(workspace, undefined, t)
        if (result?.action) dispatch(result.action)
      }
      return
    }

    const nextEntity = entityMap.get(activeEntityPath)
    if (!nextEntity) {
      return
    }

    if (
      editorState.mode === 'edit' &&
      editorState.originalPath === (nextEntity.kind === 'document' ? nextEntity.canonicalPath : nextEntity.path)
    ) {
      return
    }

    dispatch({ editorState: buildEditorState(nextEntity), type: 'session/sync-editor' })
  }, [
    activeEntityPath,
    documents,
    editorState.mode,
    editorState.originalPath,
    editorState.path,
    entityMap,
    t,
    userComponents,
    userStyles,
    domain,
    workspaceUi,
    workspace
  ])

  const createDocument = (options?: { parentId?: string | null; path?: string; title?: string }) => {
    if (!canLeaveCurrentEditor(isDirty, t)) return

    const result = workspaceUi.createDocumentDraft(workspace, options, t)
    if (result?.error) {
      window.alert(result.error)
      return
    }
    if (result?.action) dispatch(result.action)
  }

  const createComponent = (options?: { directory?: string }) => {
    if (!canLeaveCurrentEditor(isDirty, t)) return

    const result = workspaceUi.createComponentDraft(workspace, options?.directory, t)
    if (result?.error) {
      window.alert(result.error)
      return
    }
    if (result?.action) dispatch(result.action)
  }

  const openEntity = (path: string) => {
    if (!canLeaveCurrentEditor(isDirty, t)) return

    const result = workspaceUi.openEntityCommand(workspace, path, t)
    if (result?.error) {
      window.alert(result.error)
      return
    }
    if (result?.action) dispatch(result.action)
  }

  const createDocumentAtNode = (node: SidebarTreeNode) => {
    const parentDocument = sidebarDocumentsByPath.get(node.value)
    if (!parentDocument) return

    createDocument({
      parentId: parentDocument.id
    })
  }

  const createComponentAtNode = (node: SidebarTreeNode) => {
    createComponent({
      directory: getComponentCreateDirectory(node)
    })
  }

  const openDocument = useEffectEvent(({ path }: OpenDocumentEvent) => {
    const documentReference = parseDocumentReference(path)
    if (!documentReference) return

    openEntity(documentReference.path)
  })

  const handleOpenDocumentDomEvent = useEffectEvent((event: Event) => {
    const detail = (event as CustomEvent<Partial<OpenDocumentEvent>>).detail
    if (typeof detail?.path !== 'string') return

    host.events.dispatchEvent(
      new CustomEvent<OpenDocumentEvent>(openDocumentEventName, {
        detail: { path: detail.path }
      })
    )
  })

  useEffect(() => {
    const controller = new AbortController()
    const handleOpenDocumentEvent = (event: Event) => {
      openDocument((event as CustomEvent<OpenDocumentEvent>).detail)
    }
    host.events.addEventListener(openDocumentEventName, handleOpenDocumentEvent, {
      signal: controller.signal
    })
    window.addEventListener(openDocumentEventName, handleOpenDocumentDomEvent)
    return () => {
      controller.abort()
      window.removeEventListener(openDocumentEventName, handleOpenDocumentDomEvent)
    }
  }, [host])

  const saveEntry = () => {
    const result = workspaceUi.commitEditorDraft(workspace, t)
    if (result?.error) {
      window.alert(result.error)
      return
    }
    if (result?.action) commitWorkspaceAction(result.action)
  }

  const saveWorkspace = () => {
    let signature = createPageSnapshotSignature({ documents, userComponents, userStyles, varFiles })
    if (isDirty) {
      const result = workspaceUi.commitEditorDraft(workspace, t)
      if (result?.error) {
        window.alert(result.error)
        return
      }
      if (!result?.action || result.action.type !== 'entity/commit') return

      signature = syncWorkspaceState(result.action.documents, result.action.userComponents, result.action.userStyles)
      dispatch(result.action)
    }

    saveApplicationHtml({ resourceStore, plugins: host.listPlugins(), title: document.title })
    dispatch({
      signature,
      type: 'persistence/saved'
    })
  }

  const cancelEditing = () => {
    const result = workspaceUi.cancelEditing(workspace)
    if (result?.error) {
      window.alert(result.error)
      return
    }
    if (result?.action) dispatch(result.action)
  }

  const deleteEntity = () => {
    if (editorState.mode !== 'new' && activeEntity) {
      if (!window.confirm(t('confirmDeleteEntry', { title: activeEntity.title }))) return
    }

    const result = workspaceUi.deleteActiveEntity(workspace)
    if (result?.error) {
      window.alert(result.error)
      return
    }
    if (result?.action && result.action.type === 'entity/delete') {
      syncWorkspaceState(result.action.documents, result.action.userComponents, result.action.userStyles)
      dispatch(result.action)
      dispatch({
        signature: createPageSnapshotSignature({
          documents: result.action.documents,
          userComponents: result.action.userComponents,
          userStyles: result.action.userStyles,
          varFiles
        }),
        type: 'persistence/saved'
      })
    }
  }

  const activeDocumentPath =
    activeEntityPath && sidebarDocumentsByPath.has(activeEntityPath as string) ? (activeEntityPath as string) : null
  const activeComponentTreePath =
    activeEntityPath && sidebarComponentTreePaths.has(activeEntityPath) ? activeEntityPath : null

  useEffect(() => {
    dispatch({ type: 'preview/set-component-requirement', value: null })
  }, [editorState.contentType, editorState.kind, editorState.path])

  useEffect(() => {
    if (activeDocumentPath === previousActiveDocumentPathRef.current) {
      return
    }

    previousActiveDocumentPathRef.current = activeDocumentPath
    const branchValues = new Set(documentTreeCollection.getBranchValues())

    setExpandedDocumentPaths((currentPaths) => {
      const nextPaths = currentPaths.filter((path) => branchValues.has(path))

      if (activeDocumentPath) {
        for (const path of iterateDocumentAncestorPaths(activeDocumentPath, sidebarDocuments)) {
          if (branchValues.has(path) && !nextPaths.includes(path)) {
            nextPaths.push(path)
          }
        }
      }

      return nextPaths
    })
  }, [activeDocumentPath, documentTreeCollection, sidebarDocuments, sidebarDocumentsByPath])

  useEffect(() => {
    setDocumentTreeFocusedValue(activeDocumentPath ?? noTreeFocusValue)
  }, [activeDocumentPath])

  useEffect(() => {
    if (activeComponentTreePath === previousActiveComponentPathRef.current) {
      return
    }

    previousActiveComponentPathRef.current = activeComponentTreePath
    const branchValues = new Set(componentTreeData.collection.getBranchValues())

    setExpandedComponentPaths((currentPaths) => {
      const nextPaths = currentPaths.filter((path) => branchValues.has(path))

      if (activeComponentTreePath) {
        for (const value of iterateTreeAncestorValues(activeComponentTreePath, componentTreeData.parentByValue)) {
          if (branchValues.has(value) && !nextPaths.includes(value)) {
            nextPaths.push(value)
          }
        }
      }

      return nextPaths
    })
  }, [activeComponentTreePath, componentTreeData.collection, componentTreeData.parentByValue])

  useEffect(() => {
    setComponentTreeFocusedValue(activeComponentTreePath ?? noTreeFocusValue)
  }, [activeComponentTreePath])

  const documentTreeApi = tree.connect(
    useMachine(tree.machine, {
      id: documentTreeId,
      collection: documentTreeCollection,
      expandOnClick: false,
      expandedValue: expandedDocumentPaths,
      focusedValue: documentTreeFocusedValue,
      selectedValue: activeDocumentPath ? [activeDocumentPath] : [],
      onExpandedChange: ({ expandedValue }) => setExpandedDocumentPaths(expandedValue),
      onFocusChange: ({ focusedValue }) => setDocumentTreeFocusedValue(focusedValue ?? noTreeFocusValue),
      onSelectionChange: ({ selectedValue }) => {
        const nextPath = selectedValue[0] as string | undefined
        if (!nextPath || nextPath === activeEntityPath) {
          return
        }

        openEntity(nextPath)
      },
      translations: {
        treeLabel: t('documentsLabel')
      }
    }),
    normalizeProps
  )
  const componentTreeApi = tree.connect(
    useMachine(tree.machine, {
      id: componentTreeId,
      collection: componentTreeData.collection,
      expandOnClick: false,
      expandedValue: expandedComponentPaths,
      focusedValue: componentTreeFocusedValue,
      selectedValue: activeComponentTreePath ? [activeComponentTreePath] : [],
      onExpandedChange: ({ expandedValue }) => setExpandedComponentPaths(expandedValue),
      onFocusChange: ({ focusedValue }) => setComponentTreeFocusedValue(focusedValue ?? noTreeFocusValue),
      onSelectionChange: ({ selectedValue }) => {
        const nextPath = selectedValue[0] as string | undefined
        if (!nextPath || nextPath === activeEntityPath) {
          return
        }

        openEntity(nextPath)
      },
      translations: {
        treeLabel: t('componentsLabel')
      }
    }),
    normalizeProps
  )
  const sidebarTreeSelectApi = select.connect(
    useMachine(select.machine, {
      id: sidebarTreeSelectId,
      collection: sidebarTreeModeCollection,
      closeOnSelect: true,
      value: [sidebarTreeMode],
      positioning: {
        placement: 'bottom-start',
        sameWidth: true
      },
      onValueChange: ({ value }) => {
        const nextMode = value[0] as WorkspaceSidebarMode | undefined
        if (nextMode) {
          dispatch({ type: 'session/set-sidebar-mode', value: nextMode })
        }
      }
    }),
    normalizeProps
  )
  const componentFileTypeSelectApi = select.connect(
    useMachine(select.machine, {
      id: componentFileTypeSelectId,
      collection: componentFileTypeCollection,
      closeOnSelect: true,
      loopFocus: false,
      positioning: {
        placement: 'bottom-start'
      },
      value:
        editorState.kind === 'component' ? [editorState.contentType as LiteWikiUserComponentContentType] : ['text/tsx'],
      onValueChange: ({ value }) => {
        const nextValue = value[0] as LiteWikiUserComponentContentType | undefined
        if (!nextValue) return

        dispatch({ patch: { contentType: nextValue }, type: 'editor/update' })
      }
    }),
    normalizeProps
  )
  const documentTreeNodes = documentTreeCollection.getNodeChildren(documentTreeCollection.rootNode) as SidebarTreeNode[]
  const componentTreeNodes = componentTreeData.collection.getNodeChildren(
    componentTreeData.collection.rootNode
  ) as SidebarTreeNode[]
  const sidebarTreeApi = sidebarTreeMode === 'documents' ? documentTreeApi : componentTreeApi
  const sidebarTreeNodes = sidebarTreeMode === 'documents' ? documentTreeNodes : componentTreeNodes
  const editorPlaceholder = getEditorPlaceholder(t, editorState.contentType)
  const previewPlaceholder =
    editorState.contentType === 'text/jsx' ? t('componentPreviewPlaceholderJsx') : t('componentPreviewPlaceholderTsx')

  return (
    <main className={classes.main}>
      <LayoutSidebar
        currentSidebarTreeModeOption={currentSidebarTreeModeOption}
        onCreateComponent={createComponent}
        onCreateComponentAtNode={createComponentAtNode}
        onCreateDocument={() => createDocument()}
        onCreateDocumentAtNode={createDocumentAtNode}
        sidebarTreeApi={sidebarTreeApi}
        sidebarTreeMode={sidebarTreeMode}
        sidebarTreeModeOptions={sidebarTreeModeOptions}
        sidebarTreeNodes={sidebarTreeNodes}
        sidebarTreeSelectApi={sidebarTreeSelectApi}
        t={t}
      />
      <LayoutWorkspace
        componentExtension={componentExtension}
        componentFileTypeOptions={componentFileTypeOptions}
        componentFileTypeSelectApi={componentFileTypeSelectApi}
        componentPreviewRequirement={componentPreviewRequirement}
        currentComponentFileTypeOption={currentComponentFileTypeOption}
        currentEntityKindLabel={currentEntityKindLabel}
        currentTitle={currentTitle}
        CurrentEntityIcon={CurrentEntityIcon}
        editorPlaceholder={editorPlaceholder}
        editorState={editorState}
        hasPageChanges={hasPageChanges}
        isEditing={isEditing}
        onCancelEditing={cancelEditing}
        documentParentOptions={documentParentOptions}
        onDeleteEntity={deleteEntity}
        onOpenEntity={openEntity}
        onOpenTab={openEntity}
        onDocumentParentChange={(parentId) => dispatch({ patch: { parent: parentId }, type: 'editor/update' })}
        onPreviewSourceChange={(value) => dispatch({ patch: { previewSource: value }, type: 'editor/update' })}
        onSaveEntry={saveEntry}
        onSaveWorkspace={saveWorkspace}
        onSetComponentPreviewRequirement={(value) => dispatch({ type: 'preview/set-component-requirement', value })}
        onSourceChange={(value) => dispatch({ patch: { source: value }, type: 'editor/update' })}
        onStartEditing={() => dispatch({ type: 'session/set-editing', value: true })}
        openTabs={workspaceTabs}
        pageMetaItems={pageMetaItems}
        previewPlaceholder={previewPlaceholder}
        previewProvider={previewProvider}
        previewWorkspace={previewWorkspace}
        t={t}
        titleEditable={titleEditable}
        workspaceStatusLabel={workspaceStatusLabel}
      />
    </main>
  )
}

function listTextResources(resourceStore: StoreReader, query: ResourceQuery = {}) {
  return resourceStore.listResources(query).filter((record) => isTextMimeType(record.content.mimeType))
}

function getComponentCreateDirectory(node: SidebarTreeNode): string {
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
