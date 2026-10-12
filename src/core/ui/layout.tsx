import * as editable from '@zag-js/editable'
import {normalizeProps, useMachine} from '@zag-js/react'
import * as select from '@zag-js/select'
import * as tree from '@zag-js/tree-view'
import {Component, FileCode2, FileText, Folder, HardDrive, Type} from 'lucide-react'
import {openDocumentEventName} from 'lw://system/boot/runtime-common.ts'
import LayoutSidebar from 'lw://system/core/ui/components/LayoutSidebar.tsx'
import LayoutWorkspace from 'lw://system/core/ui/components/LayoutWorkspace.tsx'
import {
  buildEditorPreviewEntity,
  buildEditorState,
  buildPreviewWorkspace,
  canLeaveCurrentEditor,
  createDraftComponentPath,
  createNewEditorState,
  createNextComponentFileName,
  createNextComponentFilePathInDirectory,
  createNextDocumentNameInParent,
  createPageSnapshotSignature,
  findEntityByPath,
  getDraftComponentPath,
  getEditorDisplayTitle,
  isEditorDirty,
  normalizeComponentEditorTitle,
  prependUniquePath,
  upsertEntity
} from 'lw://system/core/ui/layout-helpers.ts'
import {buildComponentTreeData, buildDocumentTreeCollection, collectDocumentAncestorPaths, collectTreeAncestorValues} from 'lw://system/core/ui/layout-tree.ts'
import type {ComponentFileTypeOption, DocumentParentOption, SidebarTreeMode, SidebarTreeModeOption, SidebarTreeNode} from 'lw://system/core/ui/layout.types.ts'
import {downloadLiteWikiHtml} from 'lw://system/data/save-html.ts'
import {renameComponentReferencesInWorkspace} from 'lw://system/features/wiki/lib/component-rename.ts'
import {resolveDocumentReferencePath} from 'lw://system/features/wiki/lib/document-links.ts'
import {createDocumentId, getDocumentDescendantIds} from 'lw://system/features/wiki/lib/document-model.ts'
import {commitDocumentWorkspaceMutation, deleteDocumentFromWorkspace} from 'lw://system/features/wiki/lib/document-workspace.ts'
import {countCharacters, getComponentContentTypeExtension, getContentTypeLabel, getEditorPlaceholder, normalizeTitle} from 'lw://system/features/wiki/lib/wiki-content.ts'
import {
  createDocumentPath,
  createDocumentSlug,
  getComponentRelativePath,
  getDocumentSlug,
  type LiteWikiComponentPath,
  type LiteWikiDocumentPath,
  type LiteWikiLocalStylePath,
  parseComponentReference,
  parseDocumentReference
} from 'lw://system/features/wiki/lib/wiki-paths.ts'
import {createInitialWorkspace} from 'lw://system/features/wiki/lib/wiki-storage.ts'
import type {
  EditorState,
  LiteWikiDocument,
  LiteWikiDocumentContentType,
  LiteWikiEntity,
  LiteWikiEntityPath,
  LiteWikiUserComponentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
  WorkspaceAppProps
} from 'lw://system/features/wiki/types.ts'
import LiteWiki from 'lw://system/runtime/lite-wiki.js'
import {useEffect, useEffectEvent, useId, useMemo, useRef, useState} from 'react'
import {useTranslation} from 'react-i18next'
import classes from './layout.module.css'

const noTreeFocusValue = '__lite-wiki:no-tree-focus__'

export default function RootLayout({ seeds }: WorkspaceAppProps) {
  const { t } = useTranslation()
  const [initialWorkspace] = useState(() => createInitialWorkspace(seeds))
  const [documents, setDocuments] = useState<LiteWikiDocument[]>(initialWorkspace.documents)
  const [userComponents, setUserComponents] = useState<LiteWikiUserComponentEntity[]>(initialWorkspace.userComponents)
  const [userStyles, setUserStyles] = useState<LiteWikiUserStyleEntity[]>(initialWorkspace.userStyles)
  const [openEntityPaths, setOpenEntityPaths] = useState<LiteWikiEntityPath[]>(initialWorkspace.openEntityPaths)
  const [activeEntityPath, setActiveEntityPath] = useState<LiteWikiEntityPath | null>(initialWorkspace.activeEntityPath)
  const [sidebarTreeMode, setSidebarTreeMode] = useState<SidebarTreeMode>(() =>
    initialWorkspace.userComponents.some((component) => component.path === initialWorkspace.activeEntityPath) ||
    initialWorkspace.userStyles.some((style) => style.path === initialWorkspace.activeEntityPath)
      ? 'components'
      : 'documents',
  )
  const [editorState, setEditorState] = useState<EditorState>(() => {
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

    return initialEntity
      ? buildEditorState(initialEntity)
      : createNewEditorState({
          id: createDocumentId(),
          kind: 'document',
          t,
        })
  })
  const [isEditing, setIsEditing] = useState(
    () =>
      findEntityByPath(
        initialWorkspace.activeEntityPath,
        initialWorkspace.documents,
        initialWorkspace.userComponents,
        initialWorkspace.userStyles,
      ) === null,
  )
  const [componentPreviewRequirement, setComponentPreviewRequirement] = useState<boolean | null>(null)
  const [, setVarFilesVersion] = useState(0)
  const varFiles = LiteWiki.listFiles('lw://variable/')
  const [savedPageSignature, setSavedPageSignature] = useState(() =>
    createPageSnapshotSignature({
      documents: initialWorkspace.documents,
      userComponents: initialWorkspace.userComponents,
      userStyles: initialWorkspace.userStyles,
      varFiles: LiteWiki.listFiles('lw://variable/'),
    }),
  )
  const entityMap = useMemo(() => {
    const nextMap = new Map<LiteWikiEntityPath, LiteWikiEntity>()
    for (const document of documents) nextMap.set(document.canonicalPath, document)
    for (const component of userComponents) nextMap.set(component.path, component)
    for (const style of userStyles) nextMap.set(style.path, style)
    return nextMap
  }, [documents, userComponents, userStyles])

  const activeEntity = activeEntityPath ? (entityMap.get(activeEntityPath) ?? null) : null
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

    const descendantIds = getDocumentDescendantIds(documents, editorState.id)
    return [
      { id: null, label: t('documentRootLabel') },
      ...documents
        .filter((document) => document.id !== editorState.id && !descendantIds.has(document.id))
        .toSorted((left, right) => left.canonicalPath.localeCompare(right.canonicalPath))
        .map((document) => ({ id: document.id, label: document.canonicalPath })),
    ]
  }, [documents, editorState.id, editorState.kind, t])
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
      onValueChange: ({ value }) =>
        setEditorState((currentState) => ({
          ...currentState,
          title: value,
        })),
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
    initialWorkspace.activeEntityPath &&
    initialWorkspace.documents.some((document) => document.canonicalPath === initialWorkspace.activeEntityPath)
      ? initialWorkspace.activeEntityPath
      : noTreeFocusValue,
  )
  const [componentTreeFocusedValue, setComponentTreeFocusedValue] = useState<string>(() =>
    initialWorkspace.activeEntityPath &&
    (initialWorkspace.userComponents.some((component) => component.path === initialWorkspace.activeEntityPath) ||
      initialWorkspace.userStyles.some((style) => style.path === initialWorkspace.activeEntityPath))
      ? initialWorkspace.activeEntityPath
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

  useEffect(() => {
    return LiteWiki.watchFiles(() => {
      setVarFilesVersion((currentVersion) => currentVersion + 1)
    })
  }, [])

  useEffect(() => {
    if (activeEntityPath === editorState.path && editorState.mode === 'new') {
      return
    }

    if (!activeEntityPath) {
      const fallbackEntity = documents[0] ?? userComponents[0] ?? userStyles[0] ?? null
      if (fallbackEntity) {
        setIsEditing(false)
        const fallbackPath =
          'canonicalPath' in fallbackEntity
            ? (fallbackEntity as LiteWikiDocument).canonicalPath
            : (fallbackEntity as LiteWikiUserComponentEntity | LiteWikiUserStyleEntity).path
        setActiveEntityPath(fallbackPath)
      } else {
        const nextDraft = createNewEditorState({
          id: createDocumentId(),
          kind: 'document',
          t,
        })
        setIsEditing(true)
        setEditorState(nextDraft)
        setActiveEntityPath(nextDraft.path)
        setOpenEntityPaths([nextDraft.path])
      }
      return
    }

    const nextEntity = entityMap.get(activeEntityPath)
    if (!nextEntity) {
      return
    }

    setEditorState((currentState) =>
      currentState.mode === 'edit' &&
      currentState.originalPath === (nextEntity.kind === 'document' ? nextEntity.canonicalPath : nextEntity.path)
        ? currentState
        : buildEditorState(nextEntity),
    )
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
  ])

  const createDocument = (options?: { parentId?: string | null; path?: LiteWikiDocumentPath; title?: string }) => {
    if (!canLeaveCurrentEditor(isDirty, t)) return

    const parentId = options?.parentId ?? null
    const parentDocument = parentId ? (documents.find((document) => document.id === parentId) ?? null) : null
    const path = options?.path ?? createNextDocumentNameInParent(documents, t, parentDocument?.canonicalPath ?? null)
    const nextEditorState = createNewEditorState({
      id: createDocumentId(),
      kind: 'document',
      parent: parentId,
      path,
      title: options?.title ?? getDocumentSlug(path),
      t,
    })
    setSidebarTreeMode('documents')
    setIsEditing(true)
    setEditorState(nextEditorState)
    setActiveEntityPath(nextEditorState.path)
    setOpenEntityPaths((currentPaths) => prependUniquePath(currentPaths, nextEditorState.path))
  }

  const createComponent = (options?: { directory?: string }) => {
    if (!canLeaveCurrentEditor(isDirty, t)) return

    const nextEditorState = createNewEditorState({
      id: options?.directory
        ? createNextComponentFilePathInDirectory(userComponents, t, options.directory)
        : createNextComponentFileName(userComponents, t),
      kind: 'component',
      t,
    })
    setSidebarTreeMode('components')
    setIsEditing(true)
    setEditorState(nextEditorState)
    setActiveEntityPath(nextEditorState.path)
    setOpenEntityPaths((currentPaths) => prependUniquePath(currentPaths, nextEditorState.path))
  }

  const openEntity = (path: LiteWikiEntityPath) => {
    if (!canLeaveCurrentEditor(isDirty, t)) return

    if (typeof path === 'string' && !entityMap.has(path)) {
      path = resolveDocumentReferencePath(path, documents) ?? path
    }

    const existingEntity = entityMap.get(path)
    if (existingEntity) {
      setSidebarTreeMode(existingEntity.kind === 'document' ? 'documents' : 'components')
      setIsEditing(false)
      setActiveEntityPath(path)
      setOpenEntityPaths((currentPaths) => prependUniquePath(currentPaths, path))
      return
    }

    const missingDocumentReference = parseDocumentReference(path)
    if (missingDocumentReference) {
      setSidebarTreeMode('documents')
      const referenceSegments = missingDocumentReference.path.split('/')
      const parentPath = referenceSegments.slice(0, -1).join('/')
      const parentDocument = documents.find((document) => document.canonicalPath === parentPath)
      createDocument({
        parentId: parentDocument?.id ?? null,
        path: missingDocumentReference.path,
        title: getDocumentSlug(missingDocumentReference.path),
      })
    }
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

  const handleOpenDocumentEvent = useEffectEvent((event: Event) => {
    const detail = (event as CustomEvent<{ path?: string }>).detail
    if (typeof detail?.path !== 'string') return

    const documentReference = parseDocumentReference(detail.path)
    if (!documentReference) return

    openEntity(documentReference.path)
  })

  useEffect(() => {
    window.addEventListener(openDocumentEventName, handleOpenDocumentEvent)
    return () => {
      window.removeEventListener(openDocumentEventName, handleOpenDocumentEvent)
    }
  }, [])

  const applyWorkspaceState = (nextState: {
    activeEntityPath: LiteWikiEntityPath | null
    documents: LiteWikiDocument[]
    editorState: EditorState
    openEntityPaths: LiteWikiEntityPath[]
    userComponents: LiteWikiUserComponentEntity[]
    userStyles: LiteWikiUserStyleEntity[]
  }) => {
    setDocuments(nextState.documents)
    setUserComponents(nextState.userComponents)
    setUserStyles(nextState.userStyles)
    setActiveEntityPath(nextState.activeEntityPath)
    setOpenEntityPaths(nextState.openEntityPaths)
    setEditorState(nextState.editorState)
  }

  const commitEditorState = () => {
    const normalizedTitle = normalizeTitle(editorState.title)
    const now = new Date().toISOString()

    if (editorState.kind === 'document') {
      if (!normalizedTitle) {
        window.alert(t('emptyDocumentTitle'))
        return
      }

      let nextPath: LiteWikiDocumentPath
      let slug: string
      const parentId = editorState.parent as string | null
      const parentDocument = parentId ? (documents.find((document) => document.id === parentId) ?? null) : null
      try {
        slug = createDocumentSlug(normalizedTitle)
        nextPath = createDocumentPath(parentDocument ? `${parentDocument.canonicalPath}/${slug}` : slug)
      } catch (error) {
        window.alert(error instanceof Error ? error.message : String(error))
        return
      }
      const originalDocumentId = activeEntity?.kind === 'document' ? activeEntity.id : null
      if (
        documents.some(
          (document) => document.canonicalPath === nextPath && document.id !== (originalDocumentId ?? editorState.id),
        )
      ) {
        window.alert(t('duplicateDocumentName', { defaultValue: '文档名称已存在，请使用其他名称。' }))
        return
      }

      const nextDocument: LiteWikiDocument = {
        contentType: editorState.contentType as LiteWikiDocumentContentType,
        createdAt: activeEntity?.kind === 'document' ? activeEntity.createdAt : now,
        id: originalDocumentId ?? editorState.id,
        kind: 'document',
        canonicalPath: nextPath,
        parentId,
        slug,
        source: editorState.source,
        ...(activeEntity?.system ? { system: true } : {}),
        title: normalizedTitle,
        updatedAt: now,
      }
      const documentMutation = commitDocumentWorkspaceMutation({
        nextDocuments: originalDocumentId
          ? documents.map((document) => (document.id === originalDocumentId ? nextDocument : document))
          : [nextDocument, ...documents],
        previousDocuments: documents,
        updatedAt: now,
        userComponents,
      })
      const nextActivePath =
        documentMutation.documents.find((document) => document.id === nextDocument.id)?.canonicalPath ?? nextPath

      return {
        activeEntityPath: nextActivePath,
        documents: documentMutation.documents,
        editorState: buildEditorState(
          documentMutation.documents.find((document) => document.id === nextDocument.id) ?? nextDocument,
        ),
        openEntityPaths: prependUniquePath(
          openEntityPaths.map((path) => {
            const renamedDocument = documents.find((document) => document.canonicalPath === path)
            return renamedDocument?.id === nextDocument.id
              ? nextActivePath
              : (documentMutation.documents.find((document) => document.id === renamedDocument?.id)?.canonicalPath ??
                  path)
          }) as LiteWikiEntityPath[],
          nextActivePath,
        ),
        userComponents: documentMutation.userComponents,
        userStyles,
      }
    }

    if (editorState.kind === 'style') {
      const title = normalizedTitle || t('untitledEntry')
      const nextStyle: LiteWikiUserStyleEntity = {
        contentType: 'text/css',
        createdAt: activeEntity?.kind === 'style' ? activeEntity.createdAt : now,
        id: editorState.id,
        kind: 'style',
        parent: null,
        path: editorState.path as LiteWikiLocalStylePath,
        source: editorState.source,
        ...(activeEntity?.system ? { system: true } : {}),
        title,
        updatedAt: now,
      }
      const nextUserStyles =
        editorState.mode === 'new'
          ? [nextStyle, ...userStyles]
          : userStyles.map((style) => (style.path === nextStyle.path ? nextStyle : style))

      return {
        activeEntityPath: nextStyle.path,
        documents,
        editorState: buildEditorState(nextStyle),
        openEntityPaths: prependUniquePath(openEntityPaths, nextStyle.path),
        userComponents,
        userStyles: nextUserStyles,
      }
    }

    let nextComponentPath: LiteWikiComponentPath
    try {
      nextComponentPath = createDraftComponentPath(editorState, t)
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error))
      return
    }

    const originalPath = editorState.originalPath as LiteWikiComponentPath | null
    if (
      userComponents.some(
        (component) => component.path === nextComponentPath && component.path !== (originalPath ?? nextComponentPath),
      )
    ) {
      window.alert(t('duplicateComponentFileName'))
      return
    }

    const nextComponentTitle = normalizeComponentEditorTitle(editorState.title) || t('untitledEntry')
    const nextComponent: LiteWikiUserComponentEntity = {
      contentType: editorState.contentType as LiteWikiUserComponentContentType,
      createdAt: activeEntity?.kind === 'component' ? activeEntity.createdAt : now,
      id: getComponentRelativePath(nextComponentPath),
      kind: 'component',
      parent: editorState.parent as LiteWikiUserComponentEntity['parent'],
      path: nextComponentPath,
      previewSource: editorState.previewSource,
      source: editorState.source,
      ...(activeEntity?.system ? { system: true } : {}),
      title: nextComponentTitle,
      updatedAt: now,
    }
    const previousComponentPath = originalPath ?? (editorState.path as LiteWikiUserComponentEntity['path'])
    const nextOpenEntityPaths = prependUniquePath(
      openEntityPaths.map((path) =>
        path === previousComponentPath ? nextComponent.path : path,
      ) as LiteWikiEntityPath[],
      nextComponent.path,
    )

    if (!originalPath) {
      return {
        activeEntityPath: nextComponent.path,
        documents,
        editorState: buildEditorState(nextComponent),
        openEntityPaths: nextOpenEntityPaths,
        userComponents: [nextComponent, ...userComponents],
        userStyles,
      }
    }

    const nextUserComponents = userComponents.map((component) =>
      component.path === originalPath ? nextComponent : component,
    )
    const renamedWorkspace = renameComponentReferencesInWorkspace({
      documents,
      newPath: nextComponent.path,
      oldPath: originalPath,
      userComponents: nextUserComponents,
    })

    return {
      activeEntityPath: nextComponent.path,
      documents: renamedWorkspace.documents,
      editorState: buildEditorState(nextComponent),
      openEntityPaths: nextOpenEntityPaths,
      userComponents: renamedWorkspace.userComponents,
      userStyles,
    }
  }

  const saveEntity = () => {
    const nextState = commitEditorState()
    if (!nextState) return
    applyWorkspaceState(nextState)
    setIsEditing(false)
  }

  const savePage = () => {
    const nextState = commitEditorState()
    if (!nextState) return

    applyWorkspaceState(nextState)
    const nextVarFiles = LiteWiki.listFiles('lw://variable/')
    downloadLiteWikiHtml({
      documents: nextState.documents,
      userComponents: nextState.userComponents,
      userStyles: nextState.userStyles,
      title: document.title,
    })
    setSavedPageSignature(
      createPageSnapshotSignature({
        documents: nextState.documents,
        userComponents: nextState.userComponents,
        userStyles: nextState.userStyles,
        varFiles: nextVarFiles,
      }),
    )
  }

  const cancelEditing = () => {
    if (editorState.mode === 'new') {
      const nextOpenPaths = openEntityPaths.filter((path) => path !== editorState.path)
      const nextActiveEntityPath =
        nextOpenPaths[0] ?? documents[0]?.canonicalPath ?? userComponents[0]?.path ?? userStyles[0]?.path ?? null
      setOpenEntityPaths(nextOpenPaths)
      setIsEditing(nextActiveEntityPath === null)
      setActiveEntityPath(nextActiveEntityPath)
      return
    }

    if (activeEntity) {
      setEditorState(buildEditorState(activeEntity))
    }
    setIsEditing(false)
  }

  const deleteEntity = () => {
    if (editorState.mode === 'new') {
      cancelEditing()
      return
    }

    const targetEntity = activeEntity
    if (!targetEntity) return

    if (!window.confirm(t('confirmDeleteEntry', { title: targetEntity.title }))) {
      return
    }

    const targetEntityPath = targetEntity.kind === 'document' ? targetEntity.canonicalPath : targetEntity.path
    let nextDocuments = documents
    if (targetEntity.kind === 'document') {
      try {
        nextDocuments = deleteDocumentFromWorkspace(documents, targetEntity.id)
      } catch (error) {
        window.alert(error instanceof Error ? error.message : String(error))
        return
      }
    }
    const nextUserComponents =
      targetEntity.kind === 'component'
        ? userComponents.filter((component) => component.path !== targetEntity.path)
        : userComponents
    const nextUserStyles =
      targetEntity.kind === 'style' ? userStyles.filter((style) => style.path !== targetEntity.path) : userStyles
    const nextOpenPaths = openEntityPaths.filter((path) => path !== targetEntityPath)

    setDocuments(nextDocuments)
    setUserComponents(nextUserComponents)
    setUserStyles(nextUserStyles)
    setOpenEntityPaths(nextOpenPaths)
    const nextActiveEntityPath =
      nextOpenPaths[0] ??
      nextDocuments[0]?.canonicalPath ??
      nextUserComponents[0]?.path ??
      nextUserStyles[0]?.path ??
      null
    setIsEditing(nextActiveEntityPath === null)
    setActiveEntityPath(nextActiveEntityPath)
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
    setComponentPreviewRequirement(null)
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
          setSidebarTreeMode(nextMode)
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

        setEditorState((currentState) => ({
          ...currentState,
          contentType: nextValue,
        }))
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
        onDocumentParentChange={(parentId) =>
          setEditorState((currentState) => ({
            ...currentState,
            parent: parentId,
          }))
        }
        onPreviewSourceChange={(value) =>
          setEditorState({
            ...editorState,
            previewSource: value,
          })
        }
        onSaveEntity={saveEntity}
        onSavePage={savePage}
        onSetComponentPreviewRequirement={setComponentPreviewRequirement}
        onSourceChange={(value) =>
          setEditorState({
            ...editorState,
            source: value,
          })
        }
        onStartEditing={() => setIsEditing(true)}
        pageMetaItems={pageMetaItems}
        previewPlaceholder={previewPlaceholder}
        previewWorkspace={previewWorkspace}
        t={t}
        titleEditable={titleEditable}
        workspaceStatusLabel={workspaceStatusLabel}
      />
    </main>
  )
}

function getComponentCreateDirectory(node: SidebarTreeNode): string {
  if (node.value.startsWith('__component_dir__:')) {
    return node.value.slice('__component_dir__:'.length)
  }

  if (parseComponentReference(node.value)) {
    return getRelativeDirectory(getComponentRelativePath(node.value as LiteWikiComponentPath))
  }

  if (node.value.startsWith('lw://style/')) {
    return getRelativeDirectory(node.value.slice('lw://style/'.length))
  }

  return ''
}

function getRelativeDirectory(relativePath: string): string {
  const pathSegments = relativePath.split('/').filter(Boolean)
  pathSegments.pop()
  return pathSegments.join('/')
}
