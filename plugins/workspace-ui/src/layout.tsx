import {
  adoptStyleSheet,
  type ApplicationShellContext,
  isTextMimeType,
  type Resource,
  type ResourceQuery,
  type ResourceStore,
  type StoreReader
} from '@lite-wiki/core'
import type { PreviewProvider } from '@lite-wiki/preview/api'
import { isMdxPreviewErrorBoundary } from '@lite-wiki/preview/view'
import { type OpenDocumentRequest, wikiDomainServices } from '@lite-wiki/wiki-domain/api'
import { parseDocumentReference } from '@lite-wiki/wiki-domain/helpers'
import { StrictMode, useCallback, useEffect, useEffectEvent, useReducer } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { initReactI18next, useTranslation } from 'react-i18next'
import { type WorkspaceShellDependencies } from './api.ts'
import LayoutSidebar from './components/LayoutSidebar.tsx'
import LayoutWorkspace from './components/LayoutWorkspace.tsx'
import {
  buildDocumentParentOptions,
  createInitialWorkspaceState,
  createPageSnapshotSignature,
  getEditorDisplayTitle,
  isEditorDirty
} from './layout-helpers.ts'
import { getComponentCreateDirectory, type SidebarTreeNode } from './layout-tree.ts'
import classes from './layout.module.css'
import sheet from './main.css' with { type: 'css' }
import { useEditorSession } from './use-editor-session.ts'
import { usePreviewWorkspace } from './use-preview-workspace.ts'
import { useComponentSidebarTree, useDocumentSidebarTree } from './use-sidebar-tree.ts'
import { useWorkspaceCommands } from './use-workspace-commands.ts'
import { useWorkspacePersistence } from './use-workspace-persistence.ts'
import type { WorkspaceDomainServices } from './workspace-commands.ts'
import { workspaceReducer } from './workspace-reducer.ts'
import { getActiveDraft, getActiveEntity } from './workspace-selectors.ts'
import type { WorkspaceState } from './workspace-state.ts'

type RootLayoutProps = {
  previewProvider: PreviewProvider
  resourceStore: ResourceStore
  resources: readonly Resource[]
  domain: WorkspaceDomainServices
  workspaceUi: WorkspaceShellDependencies['actions']
  application: WorkspaceShellDependencies['application']
  navigation: WorkspaceShellDependencies['navigation']
  session: { read(): WorkspaceState | undefined; save(workspace: WorkspaceState): void }
}

export default async function mountWorkspaceUi(
  context: ApplicationShellContext,
  dependencies: WorkspaceShellDependencies
): Promise<void> {
  const {
    resources: resourceStore,
    preview: previewProvider,
    actions: workspaceUi,
    application,
    navigation
  } = dependencies
  const localization = application.localization
  const domain: WorkspaceDomainServices = wikiDomainServices

  const resources = wikiDomainServices.readWorkspaceResources(resourceStore)
  initReactI18next.init(localization)
  const components = listTextResources(resourceStore, { prefix: '$:/plugins/' })

  const updateDocumentTitle = () => {
    document.title = localization.t('appTitle', { ns: '@lite-wiki/workspace-ui' })
  }

  updateDocumentTitle()
  localization.on('languageChanged', updateDocumentTitle)
  context.signal.addEventListener('abort', () => localization.off('languageChanged', updateDocumentTitle), {
    once: true
  })
  adoptStyleSheet(document, sheet, context.signal)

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
      }
    })
  context.state.reactRoot = { root, createRoot }
  context.lifecycle.onDispose(() => {
    if ((context.state.reactRoot as { root: Root } | undefined)?.root === root) {
      root.unmount()
      delete context.state.reactRoot
    }
  })
  flushSync(() =>
    root.render(
      <StrictMode>
        {createPortal(
          <RootLayout
            application={application}
            navigation={navigation}
            previewProvider={previewProvider}
            resourceStore={resourceStore}
            resources={resources}
            domain={domain}
            workspaceUi={workspaceUi}
            session={{
              read: () => context.state.workspace as WorkspaceState | undefined,
              save: (workspace) => {
                context.state.workspace = workspace
              }
            }}
          />,
          document.body
        )}
      </StrictMode>
    )
  )

  console.info(localization.t('runtimeIndexSummary', { ns: '@lite-wiki/workspace-ui', count: components.length }))
}

function RootLayout({
  application,
  navigation,
  previewProvider,
  resourceStore,
  resources,
  domain,
  workspaceUi,
  session
}: RootLayoutProps) {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  const [workspace, dispatch] = useReducer(workspaceReducer, null, () =>
    createInitialWorkspaceState({ domain, resources, saved: session.read(), t })
  )
  // React 每次提交之后保存完整草稿和导航状态，Shell 重挂载时按原状态恢复。
  useEffect(() => {
    session.save(workspace)
  }, [session, workspace])

  const { documents, userComponents, userStyles } = workspace.domain
  const { activeEntityPath } = workspace.session
  const editorState = getActiveDraft(workspace)
  const { isEditing, sidebarTreeMode } = workspace.session.navigatorState
  const { componentPreviewRequirement } = workspace.preview
  const activeEntity = getActiveEntity(workspace)
  const isDirty = isEditorDirty(editorState, activeEntity)
  const currentPageSignature = createPageSnapshotSignature({ documents, userComponents, userStyles })
  const hasPageChanges = isDirty || currentPageSignature !== workspace.persistence.savedPageSignature
  const previewWorkspace = usePreviewWorkspace(documents, userComponents, userStyles, editorState, t)
  const onSetComponentPreviewRequirement = useCallback(
    (value: boolean | null) => dispatch({ type: 'preview/set-component-requirement', value }),
    [dispatch]
  )
  const documentParentOptions = buildDocumentParentOptions(documents, editorState, domain, t)

  const commands = useWorkspaceCommands({
    application,
    dispatch,
    domain,
    resourceStore,
    t,
    workspace,
    workspaceUi
  })
  useEditorSession({
    commitWorkspaceAction: commands.commitWorkspaceAction,
    dispatch,
    t,
    workspace,
    workspaceUi
  })
  useWorkspacePersistence({
    currentSignature: currentPageSignature,
    dispatch,
    hasPageChanges,
    isDirty,
    savedSignature: workspace.persistence.savedPageSignature
  })

  const sidebarDocumentsByPath = new Map(
    previewWorkspace.documents.map((document) => [document.canonicalPath, document] as const)
  )
  const activeDocumentPath = activeEntityPath && sidebarDocumentsByPath.has(activeEntityPath) ? activeEntityPath : null
  const activeComponentTreePath =
    activeEntityPath &&
    (previewWorkspace.userComponents.some((component) => component.path === activeEntityPath) ||
      previewWorkspace.userStyles.some((style) => style.path === activeEntityPath))
      ? activeEntityPath
      : null

  const documentTree = useDocumentSidebarTree({
    activeValue: activeDocumentPath,
    documents: previewWorkspace.documents,
    onOpen: commands.openEntity,
    t
  })
  const componentTree = useComponentSidebarTree({
    activeValue: activeComponentTreePath,
    components: previewWorkspace.userComponents,
    onOpen: commands.openEntity,
    styles: previewWorkspace.userStyles,
    t
  })
  const sidebarTree = sidebarTreeMode === 'documents' ? documentTree : componentTree

  // 侧栏树节点上的创建入口：把节点解析为父文档或组件目录。
  const createDocumentAtNode = (node: SidebarTreeNode) => {
    const parentDocument = sidebarDocumentsByPath.get(node.value)
    if (parentDocument) {
      commands.createDocument({ parentId: parentDocument.id })
    }
  }
  const createComponentAtNode = (node: SidebarTreeNode) => {
    commands.createComponent({ directory: getComponentCreateDirectory(node) })
  }

  const openDocument = useEffectEvent(({ path }: OpenDocumentRequest) => {
    const reference = parseDocumentReference(path)
    if (!reference) return false
    commands.openEntity(reference.path)
    return true
  })
  const saveRequested = useEffectEvent(() => commands.saveWorkspace())
  useEffect(
    () =>
      navigation.bind({
        openDocument: (path) => openDocument({ path }),
        save: () => saveRequested()
      }),
    [navigation]
  )

  const currentTitle = getEditorDisplayTitle(editorState, t)

  return (
    <main className={classes.main}>
      <LayoutSidebar
        commands={{
          createComponent: commands.createComponent,
          createComponentAtNode,
          createDocument: commands.createDocument,
          createDocumentAtNode,
          setTreeMode: (value) => dispatch({ type: 'session/set-sidebar-mode', value })
        }}
        tree={{ api: sidebarTree.api, mode: sidebarTreeMode, nodes: sidebarTree.nodes }}
      />
      <LayoutWorkspace
        commands={{
          cancelEditing: commands.cancelEditing,
          changeComponentFileType: (value) => dispatch({ patch: { contentType: value }, type: 'editor/update' }),
          changeDocumentParent: (parentId) => dispatch({ patch: { parent: parentId }, type: 'editor/update' }),
          changePreviewSource: (value) => dispatch({ patch: { previewSource: value }, type: 'editor/update' }),
          changeSource: (value) => dispatch({ patch: { source: value }, type: 'editor/update' }),
          changeTitle: (value) => dispatch({ patch: { title: value }, type: 'editor/update' }),
          deleteEntity: commands.deleteEntity,
          openEntity: commands.openEntity,
          saveEntry: commands.saveEntry,
          startEditing: () => dispatch({ type: 'session/set-editing', value: true })
        }}
        editor={{
          isEditing,
          isSystemEntity: activeEntity?.system === true,
          parentOptions: documentParentOptions,
          state: editorState
        }}
        preview={{
          onSetComponentPreviewRequirement,
          provider: previewProvider,
          requirement: componentPreviewRequirement,
          workspace: previewWorkspace
        }}
        tabs={{
          activePath: activeEntityPath,
          activeTitle: currentTitle,
          domain: workspace.domain,
          paths: workspace.session.openTabs
        }}
        toolbar={{
          actions: [{ id: 'save-html', title: t('saveWorkspace'), isSave: true, execute: () => navigation.save() }],
          hasPageChanges
        }}
      />
    </main>
  )
}

function listTextResources(resourceStore: StoreReader, query: ResourceQuery = {}) {
  return resourceStore.listResources(query).filter((record) => isTextMimeType(record.content.mimeType))
}
