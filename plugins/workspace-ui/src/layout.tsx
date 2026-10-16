import {
  type ApplicationShellContext,
  createHostedResourceUri,
  localizationCapability,
  type ResourceQuery,
  type ResourceStore,
  resourceStoreCapability,
} from '@lite-wiki/core'
import {
  type ApplicationResourceExporter,
  applicationResourceExporterCapability,
  type ResourceOverlayStoreFactory,
  resourceOverlayStoreFactoryCapability,
  type ResourceSnapshotPersistenceFactory,
  resourceSnapshotPersistenceFactoryCapability,
} from '@lite-wiki/core/application'
import {
  documentOrganizationServicesContributionId,
  documentOrganizationServicesContributionType,
} from '@lite-wiki/document-organization'
import { type LiteWikiDocumentPath, parseDocumentReference } from '@lite-wiki/document-organization/document-paths.ts'
import type { DocumentOrganizationServices } from '@lite-wiki/document-organization/services.ts'
import type {
  EditorState,
  LiteWikiEntityPath,
  LiteWikiUserComponentContentType,
  WorkspaceAppProps,
} from '@lite-wiki/document-organization/types.ts'
import { previewProviderContributionId, previewProviderContributionType } from '@lite-wiki/preview'
import { isMdxPreviewErrorBoundary } from '@lite-wiki/preview/preview-error-boundary-registry.ts'
import type { PreviewProvider } from '@lite-wiki/preview/preview-provider.ts'
import { type OpenDocumentEvent, openDocumentEventName } from '@lite-wiki/wiki-domain'
import type { WikiDomainServices } from '@lite-wiki/wiki-domain/services.ts'
import {
  countCharacters,
  getComponentContentTypeExtension,
  getContentTypeLabel,
  getEditorPlaceholder,
} from '@lite-wiki/wiki-domain/wiki-content.ts'
import {
  getComponentRelativePath,
  type LiteWikiComponentPath,
  type LiteWikiLocalStylePath,
  parseComponentReference,
} from '@lite-wiki/wiki-domain/wiki-paths.ts'
import * as editable from '@zag-js/editable'
import { normalizeProps, useMachine } from '@zag-js/react'
import * as select from '@zag-js/select'
import * as tree from '@zag-js/tree-view'
import { Component, FileCode2, FileText, Folder, HardDrive, Type } from 'lucide-react'
import { StrictMode, useEffect, useEffectEvent, useId, useMemo, useReducer, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { initReactI18next, useTranslation } from 'react-i18next'
import LayoutSidebar from './components/LayoutSidebar.tsx'
import LayoutWorkspace from './components/LayoutWorkspace.tsx'
import { ensureDocumentStyles } from './document-styles.ts'
import {
  type WorkspaceUiActions,
  workspaceUiActionsContributionId,
  workspaceUiActionsContributionType,
} from './index.ts'
import {
  buildEditorPreviewEntity,
  buildEditorState,
  buildPreviewWorkspace,
  canLeaveCurrentEditor,
  createNewEditorState,
  createPageSnapshotSignature,
  findEntityByPath,
  getDraftComponentPath,
  getEditorDisplayTitle,
  isEditorDirty,
  upsertEntity,
} from './layout-helpers.ts'
import {
  buildComponentTreeData,
  buildDocumentTreeCollection,
  collectDocumentAncestorPaths,
  collectTreeAncestorValues,
} from './layout-tree.ts'
import classes from './layout.module.css'
import type {
  ComponentFileTypeOption,
  DocumentParentOption,
  SidebarTreeMode,
  SidebarTreeModeOption,
  SidebarTreeNode,
  WorkspaceTab,
} from './layout.types.ts'
import type { WorkspaceDomainServices } from './workspace-commands.ts'
import { type WorkspaceAction, workspaceReducer } from './workspace-reducer.ts'
import { getActiveDraft, getActiveEntity, getEntityMap, getEntityPath } from './workspace-selectors.ts'
import { createWorkspaceState } from './workspace-state.ts'

const noTreeFocusValue = '__lite-wiki:no-tree-focus__'

type RootLayoutProps = WorkspaceAppProps & {
  host: ApplicationShellContext['host']
  previewProvider: PreviewProvider
  applicationResourceExporter: ApplicationResourceExporter
  overlayStoreFactory: ResourceOverlayStoreFactory
  snapshotPersistenceFactory: ResourceSnapshotPersistenceFactory
  resourceStore: ResourceStore
  domain: WorkspaceDomainServices
  workspaceUi: WorkspaceUiActions
}

export default async function mountWorkspaceUi(context: ApplicationShellContext): Promise<void> {
  const wikiDomain = context.host.contributions.get<WikiDomainServices>('wiki-domain.services', 'default')
  if (!wikiDomain) throw new Error('未找到 Wiki Domain 插件服务。')
  const documentOrganization = context.host.contributions.get<DocumentOrganizationServices>(
    documentOrganizationServicesContributionType,
    documentOrganizationServicesContributionId,
  )
  if (!documentOrganization) throw new Error('未找到 Document Organization 插件服务。')
  const domain: WorkspaceDomainServices = { ...wikiDomain, ...documentOrganization }
  const workspaceUi = context.host.contributions.get<WorkspaceUiActions>(
    workspaceUiActionsContributionType,
    workspaceUiActionsContributionId,
  )
  if (!workspaceUi) throw new Error('未找到 Workspace UI 插件服务。')
  const previewProvider = context.host.contributions.get<PreviewProvider>(
    previewProviderContributionType,
    previewProviderContributionId,
  )
  if (!previewProvider) throw new Error('未找到 Preview Provider 插件服务。')
  const applicationResourceExporter = context.host.get(applicationResourceExporterCapability)
  const overlayStoreFactory = context.host.get(resourceOverlayStoreFactoryCapability)
  const snapshotPersistenceFactory = context.host.get(resourceSnapshotPersistenceFactoryCapability)
  const resourceStore = context.host.get(resourceStoreCapability)

  const seeds = documentOrganization.readWorkspaceSeeds(resourceStore)
  const i18n = context.host.get(localizationCapability)
  initReactI18next.init(i18n)
  const components = listTextResources(resourceStore, { host: 'system' })
  const container = context.container as HTMLElement

  const updateDocumentTitle = () => {
    document.title = i18n.t('appTitle', { ns: '@lite-wiki/workspace-ui' })
  }

  updateDocumentTitle()
  i18n.on('languageChanged', updateDocumentTitle)
  ensureDocumentStyles()

  createRoot(document.createElement('div'), {
    onCaughtError(error, errorInfo) {
      if (isMdxPreviewErrorBoundary(errorInfo.errorBoundary)) return
      console.error(error)
    },
  }).render(
    <StrictMode>
      {createPortal(
        <RootLayout
          host={context.host}
          previewProvider={previewProvider}
          applicationResourceExporter={applicationResourceExporter}
          overlayStoreFactory={overlayStoreFactory}
          snapshotPersistenceFactory={snapshotPersistenceFactory}
          resourceStore={resourceStore}
          seeds={seeds}
          domain={domain}
          workspaceUi={workspaceUi}
        />,
        container,
      )}
    </StrictMode>,
  )

  console.info(
    i18n.t('runtimeIndexSummary', {
      ns: '@lite-wiki/workspace-ui',
      count: components.length,
      defaultValue: `The LiteWiki component workspace currently has ${components.length} loaded components.`,
    }),
  )
}

function RootLayout({
  host,
  applicationResourceExporter,
  overlayStoreFactory,
  snapshotPersistenceFactory,
  previewProvider,
  resourceStore,
  seeds,
  domain,
  workspaceUi,
}: RootLayoutProps) {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  const [workspace, dispatch] = useReducer(workspaceReducer, null, () => {
    const initialWorkspace = domain.createInitialWorkspace(seeds)
    const initialEntity =
      findEntityByPath(
        initialWorkspace.activeEntityPath,
        initialWorkspace.documents,
        initialWorkspace.userComponents,
        initialWorkspace.userStyles,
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
          t,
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
        varFiles: listTextResources(resourceStore, { prefix: 'lw://home/' }).filter(
          (file) => file.attributes?.resourceType === 'variable',
        ),
      }),
      sidebarTreeMode:
        initialWorkspace.userComponents.some((component) => component.path === initialWorkspace.activeEntityPath) ||
        initialWorkspace.userStyles.some((style) => style.path === initialWorkspace.activeEntityPath)
          ? 'components'
          : 'documents',
      userComponents: initialWorkspace.userComponents,
      userStyles: initialWorkspace.userStyles,
    })
  })
  const draftOverlay = useMemo(() => overlayStoreFactory.create(), [overlayStoreFactory])
  const draftPersistence = useMemo(() => snapshotPersistenceFactory.create(), [snapshotPersistenceFactory])
  const draftSaveQueue = useRef(Promise.resolve())
  const { documents, userComponents, userStyles } = workspace.domain
  const { activeEntityPath } = workspace.session
  const editorState = getActiveDraft(workspace)
  const { isEditing, sidebarTreeMode } = workspace.session.navigatorState
  const { componentPreviewRequirement } = workspace.preview
  const savedPageSignature = workspace.persistence.savedPageSignature
  const varFiles = listTextResources(resourceStore, { prefix: 'lw://home/' }).filter(
    (file) => file.attributes?.resourceType === 'variable',
  )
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
        varFiles,
      }),
    [documents, userComponents, userStyles, varFiles],
  )
  const hasPageChanges = isDirty || currentPageSignature !== savedPageSignature

  useEffect(() => {
    if (isDirty || currentPageSignature === savedPageSignature) return
    dispatch({ signature: currentPageSignature, type: 'persistence/saved' })
  }, [currentPageSignature, isDirty, savedPageSignature])

  const previewWorkspace = useMemo(
    () => buildPreviewWorkspace(documents, userComponents, userStyles, editorState, t),
    [documents, editorState, t, userComponents, userStyles],
  )
  const sidebarDocuments = useMemo(() => {
    if (editorState.kind !== 'document') return documents
    const previewEntity = buildEditorPreviewEntity(editorState, t)
    if (previewEntity.kind !== 'document') return documents
    return upsertEntity(documents, previewEntity)
  }, [documents, editorState, t])
  const sidebarDocumentsByPath = useMemo(
    () => new Map(sidebarDocuments.map((document) => [document.canonicalPath, document] as const)),
    [sidebarDocuments],
  )
  const sidebarUserComponents = useMemo(() => {
    if (editorState.kind !== 'component') return userComponents
    const previewEntity = buildEditorPreviewEntity(editorState, t)
    if (previewEntity.kind !== 'component') return userComponents
    return upsertEntity(userComponents, previewEntity)
  }, [editorState, t, userComponents])
  const sidebarUserStyles = useMemo(() => {
    if (editorState.kind !== 'style') return userStyles
    const previewEntity = buildEditorPreviewEntity(editorState, t)
    if (previewEntity.kind !== 'style') return userStyles
    return upsertEntity(userStyles, previewEntity)
  }, [editorState, t, userStyles])
  const documentParentOptions = useMemo<DocumentParentOption[]>(() => {
    if (editorState.kind !== 'document') return []

    const descendantIds = domain.getDocumentDescendantIds(documents, editorState.id)
    return [
      { id: null, label: t('documentRootLabel') },
      ...documents
        .filter((document) => document.id !== editorState.id && !descendantIds.has(document.id))
        .toSorted((left, right) => left.canonicalPath.localeCompare(right.canonicalPath))
        .map((document) => ({ id: document.id, label: document.canonicalPath })),
    ]
  }, [documents, editorState.id, editorState.kind, t, domain])
  const sidebarComponentTreePaths = useMemo<Set<LiteWikiComponentPath | LiteWikiLocalStylePath>>(
    () => new Set([...sidebarUserComponents, ...sidebarUserStyles].map((entity) => entity.path)),
    [sidebarUserComponents, sidebarUserStyles],
  )
  const characterCountLabel = t('characterCount', { count: countCharacters(editorState.source) })
  const currentTitle = getEditorDisplayTitle(editorState, t)
  const currentEntityKindLabel =
    editorState.kind === 'component'
      ? t('entityKindComponent')
      : editorState.kind === 'style'
        ? t('entityKindStyle')
        : t('entityKindDocument')
  const currentEntitySourceLabel = activeEntity?.system ? t('seedEntity') : t('localEntity')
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
      onValueChange: ({ value }) => dispatch({ patch: { title: value }, type: 'editor/update' }),
    }),
    normalizeProps,
  )
  const documentTreeCollection = useMemo(() => buildDocumentTreeCollection(sidebarDocuments, t), [sidebarDocuments, t])
  const componentTreeData = useMemo(
    () => buildComponentTreeData(sidebarUserComponents, sidebarUserStyles),
    [sidebarUserComponents, sidebarUserStyles],
  )
  const sidebarTreeModeOptions = useMemo<SidebarTreeModeOption[]>(
    () => [
      { label: t('documentsLabel'), value: 'documents' },
      { label: t('componentsLabel'), value: 'components' },
    ],
    [t],
  )
  const sidebarTreeModeCollection = useMemo(
    () =>
      select.collection<SidebarTreeModeOption>({
        items: sidebarTreeModeOptions,
        itemToString: (item) => item.label,
        itemToValue: (item) => item.value,
      }),
    [sidebarTreeModeOptions],
  )
  const componentFileTypeOptions = useMemo<ComponentFileTypeOption[]>(
    () => [
      { label: getContentTypeLabel(t, 'text/tsx'), value: 'text/tsx' },
      { label: getContentTypeLabel(t, 'text/jsx'), value: 'text/jsx' },
    ],
    [t],
  )
  const componentFileTypeCollection = useMemo(
    () =>
      select.collection<ComponentFileTypeOption>({
        items: componentFileTypeOptions,
        itemToString: (item) => item.label,
        itemToValue: (item) => item.value,
      }),
    [componentFileTypeOptions],
  )
  const currentSidebarTreeModeOption =
    sidebarTreeModeOptions.find((item) => item.value === sidebarTreeMode) ?? sidebarTreeModeOptions[0]
  const currentComponentFileTypeOption =
    componentFileTypeOptions.find(
      (item) => item.value === (editorState.contentType as LiteWikiUserComponentContentType),
    ) ?? componentFileTypeOptions[0]
  const [expandedDocumentPaths, setExpandedDocumentPaths] = useState<string[]>(() =>
    documentTreeCollection.getBranchValues(),
  )
  const [expandedComponentPaths, setExpandedComponentPaths] = useState<string[]>(() =>
    componentTreeData.collection.getBranchValues(),
  )
  const [documentTreeFocusedValue, setDocumentTreeFocusedValue] = useState<string>(() =>
    activeEntityPath && documents.some((document) => document.canonicalPath === activeEntityPath)
      ? activeEntityPath
      : noTreeFocusValue,
  )
  const [componentTreeFocusedValue, setComponentTreeFocusedValue] = useState<string>(() =>
    activeEntityPath &&
    (userComponents.some((component) => component.path === activeEntityPath) ||
      userStyles.some((style) => style.path === activeEntityPath))
      ? activeEntityPath
      : noTreeFocusValue,
  )
  const previousActiveDocumentPathRef = useRef<LiteWikiDocumentPath | null>(null)
  const previousActiveComponentPathRef = useRef<LiteWikiComponentPath | LiteWikiLocalStylePath | null>(null)
  const CurrentEntityIcon =
    editorState.kind === 'component' ? Component : editorState.kind === 'style' ? FileCode2 : FileText
  const workspaceStatusLabel = hasPageChanges ? t('workspaceDirty') : t('workspaceReady')
  const pageMetaItems = [
    {
      key: 'entity-kind',
      icon: CurrentEntityIcon,
      label: currentEntityKindLabel,
    },
    {
      key: 'content-type',
      icon: FileCode2,
      label: getContentTypeLabel(t, editorState.contentType),
    },
    {
      key: 'path',
      icon: Folder,
      label: draftComponentPath ?? editorState.path,
    },
    {
      key: 'source',
      icon: HardDrive,
      label: currentEntitySourceLabel,
    },
    {
      key: 'character-count',
      icon: Type,
      label: characterCountLabel,
    },
  ]
  const workspaceTabs = useMemo<WorkspaceTab[]>(
    () =>
      workspace.session.openTabs.map((path) => ({
        active: path === activeEntityPath,
        label: path === activeEntityPath ? currentTitle : (entityMap.get(path)?.title ?? path),
        path,
      })),
    [activeEntityPath, currentTitle, entityMap, workspace.session.openTabs],
  )

  useEffect(() => {
    const controller = new AbortController()
    resourceStore.subscribe(
      { prefix: 'lw://home/' },
      () => {
        dispatch({ type: 'runtime/variables-changed' })
      },
      { signal: controller.signal },
    )
    return () => controller.abort()
  }, [resourceStore])

  useEffect(() => {
    draftOverlay.clear()
    if (!isDirty) {
      draftSaveQueue.current = draftSaveQueue.current.then(() => draftPersistence.clear()).catch(() => undefined)
      return
    }

    const address = getEditorDraftResourceAddress(editorState, t)
    draftOverlay.write(
      address,
      {
        kind: 'text',
        mimeType: editorState.contentType,
        text: editorState.source,
      },
      {
        attributes: {
          contentType: editorState.contentType,
          id: editorState.id,
          kind: editorState.kind,
          mode: editorState.mode,
          originalPath: editorState.originalPath,
          parent: editorState.parent,
          path: editorState.path,
          previewSource: editorState.previewSource,
          title: editorState.title,
        },
      },
    )
    const snapshot = draftOverlay.snapshot()
    draftSaveQueue.current = draftSaveQueue.current.then(() => draftPersistence.save(snapshot)).catch(() => undefined)
  }, [draftOverlay, draftPersistence, editorState, isDirty, t])

  const syncWorkspaceState = (
    nextDocuments: typeof documents,
    nextUserComponents: typeof userComponents,
    nextUserStyles: typeof userStyles,
  ): string => {
    const nextVarFiles = listTextResources(resourceStore, { prefix: 'lw://home/' }).filter(
      (file) => file.attributes?.resourceType === 'variable',
    )
    domain.syncWorkspaceResourceEntries(resourceStore, {
      documents: nextDocuments,
      userComponents: nextUserComponents,
      userStyles: nextUserStyles,
      varFiles: nextVarFiles,
    })
    return createPageSnapshotSignature({
      documents: nextDocuments,
      userComponents: nextUserComponents,
      userStyles: nextUserStyles,
      varFiles: nextVarFiles,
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
          type: 'session/open-existing',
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
    workspace,
  ])

  const createDocument = (options?: { parentId?: string | null; path?: LiteWikiDocumentPath; title?: string }) => {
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

  const openEntity = (path: LiteWikiEntityPath) => {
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
      parentId: parentDocument.id,
    })
  }

  const createComponentAtNode = (node: SidebarTreeNode) => {
    createComponent({
      directory: getComponentCreateDirectory(node),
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
        detail: { path: detail.path },
      }),
    )
  })

  useEffect(() => {
    const controller = new AbortController()
    const handleOpenDocumentEvent = (event: Event) => {
      openDocument((event as CustomEvent<OpenDocumentEvent>).detail)
    }
    host.events.addEventListener(openDocumentEventName, handleOpenDocumentEvent, {
      signal: controller.signal,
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

    applicationResourceExporter.saveHtml({ title: document.title })
    dispatch({
      signature,
      type: 'persistence/saved',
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
          varFiles,
        }),
        type: 'persistence/saved',
      })
    }
  }

  const activeDocumentPath =
    activeEntityPath && sidebarDocumentsByPath.has(activeEntityPath as LiteWikiDocumentPath)
      ? (activeEntityPath as LiteWikiDocumentPath)
      : null
  const activeComponentTreePath =
    activeEntityPath &&
    sidebarComponentTreePaths.has(activeEntityPath as LiteWikiComponentPath | LiteWikiLocalStylePath)
      ? (activeEntityPath as LiteWikiComponentPath | LiteWikiLocalStylePath)
      : null

  useEffect(() => {
    dispatch({ type: 'preview/set-component-requirement', value: null })
  }, [editorState.contentType, editorState.kind, editorState.path])

  useEffect(() => {
    if (activeDocumentPath === previousActiveDocumentPathRef.current) {
      return
    }

    previousActiveDocumentPathRef.current = activeDocumentPath
    const branchValues = new Set(documentTreeCollection.getBranchValues())
    const requiredExpandedValues = activeDocumentPath
      ? collectDocumentAncestorPaths(activeDocumentPath, sidebarDocuments)
      : []

    setExpandedDocumentPaths((currentPaths) => {
      const nextPaths = currentPaths.filter((path) => branchValues.has(path))

      for (const path of requiredExpandedValues) {
        if (branchValues.has(path) && !nextPaths.includes(path)) {
          nextPaths.push(path)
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
    const requiredExpandedValues = activeComponentTreePath
      ? collectTreeAncestorValues(activeComponentTreePath, componentTreeData.parentByValue)
      : []

    setExpandedComponentPaths((currentPaths) => {
      const nextPaths = currentPaths.filter((path) => branchValues.has(path))

      for (const path of requiredExpandedValues) {
        if (branchValues.has(path) && !nextPaths.includes(path)) {
          nextPaths.push(path)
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
        const nextPath = selectedValue[0] as LiteWikiDocumentPath | undefined
        if (!nextPath || nextPath === activeEntityPath) {
          return
        }

        openEntity(nextPath)
      },
      translations: {
        treeLabel: t('documentsLabel'),
      },
    }),
    normalizeProps,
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
        const nextPath = selectedValue[0] as LiteWikiComponentPath | LiteWikiLocalStylePath | undefined
        if (!nextPath || nextPath === activeEntityPath) {
          return
        }

        openEntity(nextPath)
      },
      translations: {
        treeLabel: t('componentsLabel'),
      },
    }),
    normalizeProps,
  )
  const sidebarTreeSelectApi = select.connect(
    useMachine(select.machine, {
      id: sidebarTreeSelectId,
      collection: sidebarTreeModeCollection,
      closeOnSelect: true,
      value: [sidebarTreeMode],
      positioning: {
        placement: 'bottom-start',
        sameWidth: true,
      },
      onValueChange: ({ value }) => {
        const nextMode = value[0] as SidebarTreeMode | undefined
        if (nextMode) {
          dispatch({ type: 'session/set-sidebar-mode', value: nextMode })
        }
      },
    }),
    normalizeProps,
  )
  const componentFileTypeSelectApi = select.connect(
    useMachine(select.machine, {
      id: componentFileTypeSelectId,
      collection: componentFileTypeCollection,
      closeOnSelect: true,
      loopFocus: false,
      positioning: {
        placement: 'bottom-start',
      },
      value:
        editorState.kind === 'component' ? [editorState.contentType as LiteWikiUserComponentContentType] : ['text/tsx'],
      onValueChange: ({ value }) => {
        const nextValue = value[0] as LiteWikiUserComponentContentType | undefined
        if (!nextValue) return

        dispatch({ patch: { contentType: nextValue }, type: 'editor/update' })
      },
    }),
    normalizeProps,
  )
  const documentTreeNodes = documentTreeCollection.getNodeChildren(documentTreeCollection.rootNode) as SidebarTreeNode[]
  const componentTreeNodes = componentTreeData.collection.getNodeChildren(
    componentTreeData.collection.rootNode,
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

function listTextResources(resourceStore: ResourceStore, query: ResourceQuery = {}) {
  return resourceStore.list(query).flatMap((metadata) => {
    const content = resourceStore.read(metadata.address)
    if (!content || content.kind !== 'text') return []
    return [
      {
        attributes: metadata.attributes,
        path: metadata.address.canonicalUri,
        text: content.text,
        type: content.mimeType,
      },
    ]
  })
}

function getComponentCreateDirectory(node: SidebarTreeNode): string {
  if (node.value.startsWith('__component_dir__:')) {
    return node.value.slice('__component_dir__:'.length)
  }

  if (parseComponentReference(node.value)) {
    return getRelativeDirectory(getComponentRelativePath(node.value as LiteWikiComponentPath))
  }

  if (node.value.startsWith('lw://home/')) {
    return getRelativeDirectory(node.value.slice('lw://home/'.length))
  }

  return ''
}

function getEditorDraftResourceAddress(editorState: EditorState, t: ReturnType<typeof useTranslation>['t']): string {
  if (editorState.kind === 'document') return createHostedResourceUri('home', editorState.path)
  if (editorState.kind === 'component') return getDraftComponentPath(editorState, t)
  return editorState.path
}

function getRelativeDirectory(relativePath: string): string {
  const pathSegments = relativePath.split('/').filter(Boolean)
  pathSegments.pop()
  return pathSegments.join('/')
}
