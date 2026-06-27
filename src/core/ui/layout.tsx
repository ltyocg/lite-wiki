import LiteWiki, {type LiteWikiFile} from '#lite-wiki/runtime'
import {openDocumentEventName} from '$:/boot/runtime-common.ts'
import {CodeEditor} from '$:/core/code-editor.tsx'
import Button from '$:/core/ui/components/Button.tsx'
import LiteWikiLogo from '$:/core/ui/components/LiteWikiLogo.tsx'
import {downloadLiteWikiHtml} from '$:/data/save-html.ts'
import {DocumentRenderer} from '$:/features/wiki/components/DocumentRenderer.tsx'
import {renameComponentReferencesInWorkspace} from '$:/features/wiki/lib/component-rename.ts'
import {countCharacters, createInitialDraftBody, getComponentContentTypeExtension, getContentTypeLabel, getEditorPlaceholder, normalizeTitle} from '$:/features/wiki/lib/wiki-content.ts'
import {
  createComponentPath,
  createDocumentPath,
  createUniqueComponentPath,
  createUniqueDocumentPath,
  getComponentFileName,
  type LiteWikiComponentPath,
  type LiteWikiDocumentPath,
  type LiteWikiLocalStylePath,
  parseDocumentReference
} from '$:/features/wiki/lib/wiki-paths.ts'
import {createInitialWorkspace, suggestUntitledComponentTitle, suggestUntitledTitle} from '$:/features/wiki/lib/wiki-storage.ts'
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
} from '$:/features/wiki/types.ts'
import * as editable from '@zag-js/editable'
import {normalizeProps, useMachine} from '@zag-js/react'
import * as select from '@zag-js/select'
import * as tree from '@zag-js/tree-view'
import clsx from 'clsx'
import {CheckCircle2, ChevronRight, Component, Download, FileCode2, FilePlus2, FileText, Folder, FolderOpen, HardDrive, Trash2, Type, X} from 'lucide-react'
import {type CSSProperties, useEffect, useEffectEvent, useId, useMemo, useRef, useState} from 'react'
import {useTranslation} from 'react-i18next'
import classes from './layout.module.css'

type SidebarTreeMode = 'documents' | 'components'
type SidebarTreeModeOption = {
  label: string
  value: SidebarTreeMode
}

type ComponentFileTypeOption = {
  label: string
  value: LiteWikiUserComponentContentType
}

const noTreeFocusValue = '__lite-wiki:no-tree-focus__'

type SidebarTreeNode = {
  children?: SidebarTreeNode[]
  icon: 'component' | 'document' | 'folder' | 'style'
  label: string
  value: string
}

export default function RootLayout({ seeds }: WorkspaceAppProps) {
  const { t } = useTranslation()
  const [initialWorkspace] = useState(() => createInitialWorkspace(seeds))
  const [documents, setDocuments] = useState<LiteWikiDocument[]>(initialWorkspace.documents)
  const [userComponents, setUserComponents] = useState<LiteWikiUserComponentEntity[]>(
    initialWorkspace.userComponents,
  )
  const [userStyles, setUserStyles] = useState<LiteWikiUserStyleEntity[]>(
    initialWorkspace.userStyles,
  )
  const [openEntityPaths, setOpenEntityPaths] = useState<LiteWikiEntityPath[]>(
    initialWorkspace.openEntityPaths,
  )
  const [activeEntityPath, setActiveEntityPath] = useState<LiteWikiEntityPath | null>(
    initialWorkspace.activeEntityPath,
  )
  const [sidebarTreeMode, setSidebarTreeMode] = useState<SidebarTreeMode>(() =>
    initialWorkspace.userComponents.some(
      (component) => component.path === initialWorkspace.activeEntityPath,
    ) ||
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
          id: createNextDocumentName(initialWorkspace.documents, t),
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
  const [componentPreviewRequirement, setComponentPreviewRequirement] = useState<boolean | null>(
    null,
  )
  const [, setVarFilesVersion] = useState(0)
  const varFiles = LiteWiki.listFiles('$:/var/')
  const [savedPageSignature, setSavedPageSignature] = useState(() =>
    createPageSnapshotSignature({
      documents: initialWorkspace.documents,
      userComponents: initialWorkspace.userComponents,
      userStyles: initialWorkspace.userStyles,
      varFiles: LiteWiki.listFiles('$:/var/'),
    }),
  )
  const entityMap = useMemo(() => {
    const nextMap = new Map<LiteWikiEntityPath, LiteWikiEntity>()
    for (const document of documents) nextMap.set(document.path, document)
    for (const component of userComponents) nextMap.set(component.path, component)
    for (const style of userStyles) nextMap.set(style.path, style)
    return nextMap
  }, [documents, userComponents, userStyles])

  const activeEntity = activeEntityPath ? (entityMap.get(activeEntityPath) ?? null) : null
  const isDirty = isEditorDirty(editorState, activeEntity)
  const draftComponentPath =
    editorState.kind === 'component' ? getDraftComponentPath(editorState, t) : null
  const componentExtension =
    editorState.kind === 'component'
      ? getComponentContentTypeExtension(
          editorState.contentType as LiteWikiUserComponentContentType,
        )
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
    if (editorState.kind !== 'document') {
      return documents
    }

    const previewEntity = buildEditorPreviewEntity(editorState, t)
    if (previewEntity.kind !== 'document') {
      return documents
    }

    return upsertEntity(documents, previewEntity)
  }, [documents, editorState, t])
  const sidebarDocumentsByPath = useMemo(
    () => new Map(sidebarDocuments.map((document) => [document.path, document] as const)),
    [sidebarDocuments],
  )
  const sidebarUserComponents = useMemo(() => {
    if (editorState.kind !== 'component') {
      return userComponents
    }

    const previewEntity = buildEditorPreviewEntity(editorState, t)
    if (previewEntity.kind !== 'component') {
      return userComponents
    }

    return upsertEntity(userComponents, previewEntity)
  }, [editorState, t, userComponents])
  const sidebarUserStyles = useMemo(() => {
    if (editorState.kind !== 'style') {
      return userStyles
    }

    const previewEntity = buildEditorPreviewEntity(editorState, t)
    if (previewEntity.kind !== 'style') {
      return userStyles
    }

    return upsertEntity(userStyles, previewEntity)
  }, [editorState, t, userStyles])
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
      placeholder: {
        edit:
          editorState.kind === 'component' ? t('componentNamePlaceholder') : t('titlePlaceholder'),
        preview:
          editorState.kind === 'component' ? t('componentNamePlaceholder') : t('titlePlaceholder'),
      },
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
  const documentTreeCollection = useMemo(
    () => buildDocumentTreeCollection(sidebarDocuments, t),
    [sidebarDocuments, t],
  )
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
    sidebarTreeModeOptions.find((item) => item.value === sidebarTreeMode) ??
    sidebarTreeModeOptions[0]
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
    initialWorkspace.documents.some(
      (document) => document.path === initialWorkspace.activeEntityPath,
    )
      ? initialWorkspace.activeEntityPath
      : noTreeFocusValue,
  )
  const [componentTreeFocusedValue, setComponentTreeFocusedValue] = useState<string>(() =>
    initialWorkspace.activeEntityPath &&
    (initialWorkspace.userComponents.some(
      (component) => component.path === initialWorkspace.activeEntityPath,
    ) ||
      initialWorkspace.userStyles.some((style) => style.path === initialWorkspace.activeEntityPath))
      ? initialWorkspace.activeEntityPath
      : noTreeFocusValue,
  )
  const previousActiveDocumentPathRef = useRef<LiteWikiDocumentPath | null>(null)
  const previousActiveComponentPathRef = useRef<
    LiteWikiComponentPath | LiteWikiLocalStylePath | null
  >(null)
  const CurrentEntityIcon =
    editorState.kind === 'component'
      ? Component
      : editorState.kind === 'style'
        ? FileCode2
        : FileText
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
        setActiveEntityPath(fallbackEntity.path)
      } else {
        const nextDraft = createNewEditorState({
          id: createNextDocumentName(documents, t),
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
      currentState.mode === 'edit' && currentState.originalPath === nextEntity.path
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

  const createDocument = (options?: { id?: string; title?: string }) => {
    if (!canLeaveCurrentEditor(isDirty, t)) return

    const id = options?.id ?? createNextDocumentName(documents, t)
    const nextEditorState = createNewEditorState({
      id,
      kind: 'document',
      title: options?.title,
      t,
    })
    setSidebarTreeMode('documents')
    setIsEditing(true)
    setEditorState(nextEditorState)
    setActiveEntityPath(nextEditorState.path)
    setOpenEntityPaths((currentPaths) => prependUniquePath(currentPaths, nextEditorState.path))
  }

  const createComponent = () => {
    if (!canLeaveCurrentEditor(isDirty, t)) return

    const nextEditorState = createNewEditorState({
      id: createNextComponentFileName(userComponents, t),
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
      createDocument({
        id: missingDocumentReference.path,
        title: missingDocumentReference.path,
      })
    }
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
    const title = normalizeTitle(editorState.title) || t('untitledEntry')
    const now = new Date().toISOString()

    if (editorState.kind === 'document') {
      let nextPath: LiteWikiDocumentPath
      try {
        nextPath = createDocumentPath(title)
      } catch (error) {
        window.alert(error instanceof Error ? error.message : String(error))
        return
      }
      const originalPath = editorState.originalPath
      if (
        documents.some(
          (document) => document.path === nextPath && document.path !== (originalPath ?? nextPath),
        )
      ) {
        window.alert(
          t('duplicateDocumentName', { defaultValue: '文档名称已存在，请使用其他名称。' }),
        )
        return
      }

      const nextDocument: LiteWikiDocument = {
        contentType: editorState.contentType as LiteWikiDocumentContentType,
        createdAt: activeEntity?.kind === 'document' ? activeEntity.createdAt : now,
        id: nextPath,
        kind: 'document',
        parent: editorState.parent as LiteWikiDocumentPath | null,
        path: nextPath,
        source: editorState.source,
        ...(activeEntity?.system ? { system: true } : {}),
        title: nextPath,
        updatedAt: now,
      }
      const nextDocuments = replaceDocumentWithPathUpdate(
        documents,
        nextDocument,
        originalPath as LiteWikiDocumentPath | null,
      )

      return {
        activeEntityPath: nextDocument.path,
        documents: nextDocuments,
        editorState: buildEditorState(nextDocument),
        openEntityPaths: prependUniquePath(
          openEntityPaths.map((path) =>
            path === originalPath ? nextDocument.path : path,
          ) as LiteWikiEntityPath[],
          nextDocument.path,
        ),
        userComponents,
        userStyles,
      }
    }

    if (editorState.kind === 'style') {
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
        (component) =>
          component.path === nextComponentPath &&
          component.path !== (originalPath ?? nextComponentPath),
      )
    ) {
      window.alert(t('duplicateComponentFileName'))
      return
    }

    const nextComponentTitle =
      normalizeComponentEditorTitle(editorState.title) || t('untitledEntry')
    const nextComponent: LiteWikiUserComponentEntity = {
      contentType: editorState.contentType as LiteWikiUserComponentContentType,
      createdAt: activeEntity?.kind === 'component' ? activeEntity.createdAt : now,
      id: nextComponentPath.slice(3),
      kind: 'component',
      parent: editorState.parent as LiteWikiUserComponentEntity['parent'],
      path: nextComponentPath,
      previewSource: editorState.previewSource,
      source: editorState.source,
      ...(activeEntity?.system ? { system: true } : {}),
      title: nextComponentTitle,
      updatedAt: now,
    }
    const previousComponentPath =
      originalPath ?? (editorState.path as LiteWikiUserComponentEntity['path'])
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
    const nextVarFiles = LiteWiki.listFiles('$:/var/')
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
        nextOpenPaths[0] ??
        documents[0]?.path ??
        userComponents[0]?.path ??
        userStyles[0]?.path ??
        null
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

    const nextDocuments =
      targetEntity.kind === 'document'
        ? documents.filter((document) => document.path !== targetEntity.path)
        : documents
    const nextUserComponents =
      targetEntity.kind === 'component'
        ? userComponents.filter((component) => component.path !== targetEntity.path)
        : userComponents
    const nextUserStyles =
      targetEntity.kind === 'style'
        ? userStyles.filter((style) => style.path !== targetEntity.path)
        : userStyles
    const nextOpenPaths = openEntityPaths.filter((path) => path !== targetEntity.path)

    setDocuments(nextDocuments)
    setUserComponents(nextUserComponents)
    setUserStyles(nextUserStyles)
    setOpenEntityPaths(nextOpenPaths)
    const nextActiveEntityPath =
      nextOpenPaths[0] ??
      nextDocuments[0]?.path ??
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
      ? collectDocumentAncestorPaths(activeDocumentPath, sidebarDocumentsByPath)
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
  }, [activeDocumentPath, documentTreeCollection, sidebarDocumentsByPath])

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
      onFocusChange: ({ focusedValue }) =>
        setDocumentTreeFocusedValue(focusedValue ?? noTreeFocusValue),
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
      onFocusChange: ({ focusedValue }) =>
        setComponentTreeFocusedValue(focusedValue ?? noTreeFocusValue),
      onSelectionChange: ({ selectedValue }) => {
        const nextPath = selectedValue[0] as
          | LiteWikiComponentPath
          | LiteWikiLocalStylePath
          | undefined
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
        editorState.kind === 'component'
          ? [editorState.contentType as LiteWikiUserComponentContentType]
          : ['text/tsx'],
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
  const documentTreeNodes = documentTreeCollection.getNodeChildren(
    documentTreeCollection.rootNode,
  ) as SidebarTreeNode[]
  const componentTreeNodes = componentTreeData.collection.getNodeChildren(
    componentTreeData.collection.rootNode,
  ) as SidebarTreeNode[]
  const sidebarTreeApi = sidebarTreeMode === 'documents' ? documentTreeApi : componentTreeApi
  const sidebarTreeNodes = sidebarTreeMode === 'documents' ? documentTreeNodes : componentTreeNodes
  const SidebarTreeIcon = sidebarTreeMode === 'documents' ? FolderOpen : Component
  const SidebarTreeMetaIcon = sidebarTreeMode === 'documents' ? FileText : Component
  const sidebarTreeCountLabel =
    sidebarTreeMode === 'documents'
      ? t('documentCount', { count: sidebarDocuments.length })
      : t('componentFileTreeCount', {
          count: sidebarUserComponents.length + sidebarUserStyles.length,
        })

  return (
    <main className={classes.main}>
      <aside className={classes.sidebar}>
        <div className={classes.sidebarHeader}>
          <div className={classes.sidebarBrand}>
            <LiteWikiLogo className={classes.sidebarBrandMark} />
            <div className={classes.sidebarBrandCopy}>
              <h1 className={classes.sidebarTitle}>{t('appTitle')}</h1>
            </div>
          </div>
          <Button
            onClick={sidebarTreeMode === 'documents' ? () => createDocument() : createComponent}
          >
            {sidebarTreeMode === 'documents' ? (
              <FilePlus2 aria-hidden="true" />
            ) : (
              <Component aria-hidden="true" />
            )}
            <span>{sidebarTreeMode === 'documents' ? t('newEntry') : t('newComponent')}</span>
          </Button>
        </div>
        <div className={classes.sidebarBody}>
          <section {...sidebarTreeApi.getRootProps()} className={classes.sidebarSection}>
            <div className={classes.sidebarSectionHeader}>
              <div
                {...sidebarTreeSelectApi.getRootProps()}
                className={classes.sidebarSectionTitleSelectRoot}
              >
                <label {...sidebarTreeSelectApi.getLabelProps()} className={classes.visuallyHidden}>
                  {t('sidebarTreeLabel')}
                </label>
                <div {...sidebarTreeSelectApi.getControlProps()}>
                  <button
                    {...sidebarTreeSelectApi.getTriggerProps()}
                    className={classes.sidebarSectionTitleSelectTrigger}
                    type="button"
                  >
                    <span className={classes.sidebarSectionTitle}>
                      <SidebarTreeIcon className={classes.inlineIcon} aria-hidden="true" />
                      <span {...sidebarTreeSelectApi.getValueTextProps()}>
                        {currentSidebarTreeModeOption?.label}
                      </span>
                    </span>
                    <span
                      {...sidebarTreeSelectApi.getIndicatorProps()}
                      className={clsx(
                        classes.sidebarSectionTitleSelectIndicator,
                        sidebarTreeSelectApi.open && classes.sidebarSectionTitleSelectIndicatorOpen,
                      )}
                    >
                      <ChevronRight className={classes.inlineIcon} aria-hidden="true" />
                    </span>
                  </button>
                </div>
                <select {...sidebarTreeSelectApi.getHiddenSelectProps()} />
                <div
                  {...sidebarTreeSelectApi.getPositionerProps()}
                  className={classes.sidebarSectionTitleSelectPositioner}
                >
                  <div
                    {...sidebarTreeSelectApi.getContentProps()}
                    className={classes.sidebarSectionTitleSelectContent}
                  >
                    <div {...sidebarTreeSelectApi.getListProps()}>
                      {sidebarTreeModeOptions.map((item) => {
                        const itemState = sidebarTreeSelectApi.getItemState({ item })
                        const ItemIcon = item.value === 'documents' ? FolderOpen : Component

                        return (
                          <div
                            key={item.value}
                            {...sidebarTreeSelectApi.getItemProps({ item })}
                            className={clsx(
                              classes.sidebarSectionTitleSelectItem,
                              itemState.highlighted &&
                                classes.sidebarSectionTitleSelectItemHighlighted,
                              itemState.selected && classes.sidebarSectionTitleSelectItemSelected,
                            )}
                          >
                            <span className={classes.sidebarSectionTitleSelectItemLabel}>
                              <ItemIcon className={classes.inlineIcon} aria-hidden="true" />
                              <span {...sidebarTreeSelectApi.getItemTextProps({ item })}>
                                {item.label}
                              </span>
                            </span>
                            <span
                              {...sidebarTreeSelectApi.getItemIndicatorProps({ item })}
                              className={classes.sidebarSectionTitleSelectItemIndicator}
                            >
                              <CheckCircle2 className={classes.inlineIcon} aria-hidden="true" />
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
              </div>
              <span className={classes.sidebarSectionMeta}>
                <SidebarTreeMetaIcon className={classes.inlineIcon} aria-hidden="true" />
                <span>{sidebarTreeCountLabel}</span>
              </span>
            </div>
            <div {...sidebarTreeApi.getTreeProps()} className={classes.documentTree}>
              {sidebarTreeNodes.map((node, index) => (
                <SidebarTreeNodeView
                  key={node.value}
                  api={sidebarTreeApi}
                  indexPath={[index]}
                  node={node}
                />
              ))}
            </div>
          </section>
        </div>
      </aside>
      <section className={classes.workspace}>
        <header className={classes.topbar}>
          <div className={classes.breadcrumbs}>
            <span className={classes.breadcrumb}>{t('appTitle')}</span>
            <ChevronRight className={classes.breadcrumbSeparator} aria-hidden="true" />
            <span className={classes.breadcrumb}>
              <CurrentEntityIcon className={classes.inlineIcon} aria-hidden="true" />
              <span>{currentEntityKindLabel}</span>
            </span>
            <ChevronRight className={classes.breadcrumbSeparator} aria-hidden="true" />
            <span className={clsx(classes.breadcrumb, classes.breadcrumbCurrent)}>
              <CurrentEntityIcon className={classes.inlineIcon} aria-hidden="true" />
              <span>{currentTitle}</span>
            </span>
          </div>

          <div className={classes.topbarActions}>
            <Button
              aria-label={`${t('savePage')} (${workspaceStatusLabel})`}
              className={clsx(
                classes.primaryButton,
                classes.pageSaveButton,
                hasPageChanges && classes.pageSaveButtonDirty,
              )}
              onClick={savePage}
              title={`${t('savePage')} (${workspaceStatusLabel})`}
            >
              <Download aria-hidden="true" />
              <span
                className={clsx(
                  classes.pageSaveIndicator,
                  hasPageChanges ? classes.pageSaveIndicatorDirty : classes.pageSaveIndicatorClean,
                )}
                aria-hidden="true"
              />
              <span>{t('savePage')}</span>
              <span className={classes.visuallyHidden}>{workspaceStatusLabel}</span>
            </Button>
          </div>
        </header>

        <div className={classes.workspaceBody}>
          <div className={classes.pageColumn}>
            <div className={classes.pageHero}>
              <div className={classes.pageHeroCopy}>
                {isEditing ? (
                  <div {...titleEditable.getRootProps()} className={classes.titleField}>
                    <label {...titleEditable.getLabelProps()} className={classes.visuallyHidden}>
                      {editorState.kind === 'component' ? t('componentNameLabel') : t('titleLabel')}
                    </label>
                    <div {...titleEditable.getAreaProps()} className={classes.titleFieldRow}>
                      <div className={classes.pageTitleInlineGroup}>
                        <input
                          {...titleEditable.getInputProps()}
                          className={classes.pageTitleInput}
                        />
                        {editorState.kind === 'component' ? (
                          <span className={classes.pageTitleSuffix}>{componentExtension}</span>
                        ) : null}
                      </div>
                      <div className={classes.pageHeroActions}>
                        <Button className={classes.ghostButton} onClick={cancelEditing}>
                          <X aria-hidden="true" />
                          <span>{t('cancel')}</span>
                        </Button>
                        <Button
                          className={clsx(classes.ghostButton, classes.ghostButtonDanger)}
                          onClick={deleteEntity}
                        >
                          <Trash2 aria-hidden="true" />
                          <span>{t('delete')}</span>
                        </Button>
                        <Button className={classes.primaryButton} onClick={saveEntity}>
                          <CheckCircle2 aria-hidden="true" />
                          <span>{t('confirm')}</span>
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className={classes.titleField}>
                    <div className={classes.titleFieldRow}>
                      <h2 className={classes.pageTitleDisplay}>{currentTitle}</h2>
                      <div className={classes.pageHeroActions}>
                        <Button className={classes.ghostButton} onClick={() => setIsEditing(true)}>
                          <FileCode2 aria-hidden="true" />
                          <span>{t('edit')}</span>
                        </Button>
                        <Button
                          className={clsx(classes.ghostButton, classes.ghostButtonDanger)}
                          onClick={deleteEntity}
                        >
                          <Trash2 aria-hidden="true" />
                          <span>{t('delete')}</span>
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className={classes.metaPills}>
              {pageMetaItems.map(({ icon: Icon, key, label }) =>
                key === 'content-type' && editorState.kind === 'component' && isEditing ? (
                  <div
                    key={key}
                    {...componentFileTypeSelectApi.getRootProps()}
                    className={clsx(classes.metaPill, classes.metaPillSelectRoot)}
                  >
                    <label
                      {...componentFileTypeSelectApi.getLabelProps()}
                      className={classes.visuallyHidden}
                    >
                      {t('componentFileTypeLabel')}
                    </label>
                    <div {...componentFileTypeSelectApi.getControlProps()}>
                      <button
                        {...componentFileTypeSelectApi.getTriggerProps()}
                        className={classes.metaPillSelectTrigger}
                        type="button"
                      >
                        <Icon className={classes.inlineIcon} aria-hidden="true" />
                        <span {...componentFileTypeSelectApi.getValueTextProps()}>
                          {currentComponentFileTypeOption?.label ?? label}
                        </span>
                        <span
                          {...componentFileTypeSelectApi.getIndicatorProps()}
                          className={clsx(
                            classes.metaPillSelectIndicator,
                            componentFileTypeSelectApi.open && classes.metaPillSelectIndicatorOpen,
                          )}
                        >
                          <ChevronRight className={classes.inlineIcon} aria-hidden="true" />
                        </span>
                      </button>
                    </div>
                    <select {...componentFileTypeSelectApi.getHiddenSelectProps()} />
                    <div
                      {...componentFileTypeSelectApi.getPositionerProps()}
                      className={classes.metaPillSelectPositioner}
                    >
                      <div
                        {...componentFileTypeSelectApi.getContentProps()}
                        className={classes.metaPillSelectContent}
                      >
                        <div {...componentFileTypeSelectApi.getListProps()}>
                          {componentFileTypeOptions.map((item) => {
                            const itemState = componentFileTypeSelectApi.getItemState({ item })

                            return (
                              <div
                                key={item.value}
                                {...componentFileTypeSelectApi.getItemProps({ item })}
                                className={clsx(
                                  classes.metaPillSelectItem,
                                  itemState.highlighted && classes.metaPillSelectItemHighlighted,
                                  itemState.selected && classes.metaPillSelectItemSelected,
                                )}
                              >
                                <span {...componentFileTypeSelectApi.getItemTextProps({ item })}>
                                  {item.label}
                                </span>
                                <span
                                  {...componentFileTypeSelectApi.getItemIndicatorProps({ item })}
                                  className={classes.metaPillSelectItemIndicator}
                                >
                                  <CheckCircle2 className={classes.inlineIcon} aria-hidden="true" />
                                </span>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <span key={key} className={classes.metaPill}>
                    <Icon className={classes.inlineIcon} aria-hidden="true" />
                    <span>{label}</span>
                  </span>
                ),
              )}
            </div>

            <div className={clsx(classes.pageSplit, !isEditing && classes.pageSplitPreviewOnly)}>
              {isEditing ? (
                <div className={classes.editorShell}>
                  <div className={classes.editorSection}>
                    <div className={classes.editorSectionHeader}>
                      <h3 className={classes.editorSectionTitle}>{t('entryEditorLabel')}</h3>
                    </div>
                    <div className={classes.editorFrame}>
                      <CodeEditor
                        ariaLabel={t('entryEditorAriaLabel')}
                        minHeight="calc(var(--size-px-14) + var(--size-px-13))"
                        placeholder={getEditorPlaceholder(t, editorState.contentType)}
                        value={editorState.source}
                        onChange={(value) =>
                          setEditorState({
                            ...editorState,
                            source: value,
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              ) : null}

              <section
                className={clsx(
                  classes.previewPanel,
                  !isEditing && classes.previewPanelPreviewOnly,
                )}
              >
                {editorState.kind === 'component' && componentPreviewRequirement !== false ? (
                  <div className={classes.editorSection}>
                    <div className={classes.editorSectionHeader}>
                      <h3 className={classes.editorSectionTitle}>
                        {t('componentPreviewEditorLabel')}
                      </h3>
                      <p className={classes.editorSectionHint}>{t('componentPreviewEditorHint')}</p>
                    </div>
                    <div className={classes.editorFrame}>
                      <CodeEditor
                        ariaLabel={t('componentPreviewEditorAriaLabel')}
                        minHeight="220px"
                        placeholder={
                          editorState.contentType === 'text/jsx'
                            ? t('componentPreviewPlaceholderJsx')
                            : t('componentPreviewPlaceholderTsx')
                        }
                        readOnly={!isEditing}
                        value={editorState.previewSource}
                        onChange={(value) =>
                          setEditorState({
                            ...editorState,
                            previewSource: value,
                          })
                        }
                      />
                    </div>
                  </div>
                ) : null}
                <div className={classes.previewSurface} data-lite-wiki-preview-surface="">
                  <DocumentRenderer
                    entity={previewWorkspace.activeEntity}
                    onComponentPreviewRequirementChange={setComponentPreviewRequirement}
                    openDocument={openEntity}
                    userComponents={previewWorkspace.userComponents}
                    userStyles={previewWorkspace.userStyles}
                  />
                </div>
              </section>
            </div>
          </div>
        </div>
      </section>
    </main>
  )
}

function SidebarTreeNodeView({
  api,
  indexPath,
  node,
}: {
  api: tree.Api
  indexPath: number[]
  node: SidebarTreeNode
}) {
  const nodeProps = { indexPath, node }
  const nodeState = api.getNodeState(nodeProps)
  const depthStyle = { '--tree-depth': String(Math.max(0, nodeState.depth - 1)) } as CSSProperties
  const rowClassName = clsx(
    classes.documentTreeNode,
    nodeState.selected && classes.documentTreeNodeSelected,
    nodeState.focused && classes.documentTreeNodeFocused,
  )

  if (nodeState.isBranch) {
    return (
      <div {...api.getBranchProps(nodeProps)} className={classes.documentTreeBranch}>
        <div {...api.getBranchControlProps(nodeProps)} className={rowClassName} style={depthStyle}>
          <button
            {...api.getBranchTriggerProps(nodeProps)}
            type="button"
            className={classes.documentTreeTrigger}
          >
            <ChevronRight
              {...api.getBranchIndicatorProps(nodeProps)}
              className={clsx(
                classes.documentTreeIndicator,
                nodeState.expanded && classes.documentTreeIndicatorExpanded,
              )}
              aria-hidden="true"
            />
          </button>
          {nodeState.expanded ? (
            <FolderOpen className={classes.documentTreeNodeIcon} aria-hidden="true" />
          ) : (
            <Folder className={classes.documentTreeNodeIcon} aria-hidden="true" />
          )}
          <span {...api.getBranchTextProps(nodeProps)} className={classes.documentTreeLabel}>
            {node.label}
          </span>
        </div>
        <div
          {...api.getBranchContentProps(nodeProps)}
          className={classes.documentTreeBranchContent}
        >
          {node.children?.map((childNode, childIndex) => (
            <SidebarTreeNodeView
              key={childNode.value}
              api={api}
              indexPath={[...indexPath, childIndex]}
              node={childNode}
            />
          ))}
        </div>
      </div>
    )
  }

  return (
    <div {...api.getItemProps(nodeProps)} className={rowClassName} style={depthStyle}>
      <span className={classes.documentTreeTriggerSpacer} aria-hidden="true" />
      {node.icon === 'component' ? (
        <Component className={classes.documentTreeNodeIcon} aria-hidden="true" />
      ) : node.icon === 'style' ? (
        <FileCode2 className={classes.documentTreeNodeIcon} aria-hidden="true" />
      ) : (
        <FileText className={classes.documentTreeNodeIcon} aria-hidden="true" />
      )}
      <span {...api.getItemTextProps(nodeProps)} className={classes.documentTreeLabel}>
        {node.label}
      </span>
    </div>
  )
}

function buildEditorState(entity: LiteWikiEntity): EditorState {
  return {
    contentType: entity.contentType,
    id: entity.id,
    kind: entity.kind,
    mode: 'edit',
    originalPath: entity.path,
    parent: entity.parent,
    path: entity.path,
    previewSource: entity.kind === 'component' ? entity.previewSource : '',
    source: entity.source,
    title: entity.title,
  }
}

function createPageSnapshotSignature(options: {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
  varFiles: LiteWikiFile[]
}): string {
  return JSON.stringify({
    documents: options.documents.map((document) => ({
      contentType: document.contentType,
      parent: document.parent ?? null,
      path: document.path,
      source: document.source,
      system: document.system === true,
      title: document.title,
    })),
    userComponents: options.userComponents.map((component) => ({
      contentType: component.contentType,
      parent: component.parent ?? null,
      path: component.path,
      previewSource: component.previewSource,
      source: component.source,
      system: component.system === true,
      title: component.title,
    })),
    userStyles: options.userStyles.map((style) => ({
      contentType: style.contentType,
      parent: style.parent,
      path: style.path,
      source: style.source,
      system: style.system === true,
      title: style.title,
    })),
    varFiles: options.varFiles.map((file) => ({
      path: file.path,
      text: file.text,
      type: file.type,
    })),
  })
}

function createNewEditorState(options: {
  id: string
  kind: LiteWikiEntity['kind']
  t: ReturnType<typeof useTranslation>['t']
  title?: string
}): EditorState {
  const title =
    normalizeTitle(
      options.title ??
        (options.kind === 'component'
          ? suggestUntitledComponentTitle(options.t)
          : suggestUntitledTitle(options.t)),
    ) || options.t('untitledEntry')

  return {
    contentType:
      options.kind === 'component'
        ? 'text/tsx'
        : options.kind === 'style'
          ? 'text/css'
          : 'text/mdx',
    id: options.id,
    kind: options.kind,
    mode: 'new',
    originalPath: null,
    parent: null,
    path:
      options.kind === 'component'
        ? createComponentPath(options.id)
        : options.kind === 'style'
          ? (options.id as LiteWikiLocalStylePath)
          : createDocumentPath(options.id),
    previewSource: '',
    source:
      options.kind === 'component'
        ? createInitialComponentSource(title)
        : options.kind === 'style'
          ? ''
          : createInitialDraftBody(title, options.t),
    title,
  }
}

function buildPreviewWorkspace(
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[],
  userStyles: LiteWikiUserStyleEntity[],
  editorState: EditorState,
  t: ReturnType<typeof useTranslation>['t'],
): {
  activeEntity: LiteWikiEntity
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
} {
  const activeEntity = buildEditorPreviewEntity(editorState, t)

  if (activeEntity.kind === 'document') {
    return {
      activeEntity,
      documents: upsertEntity(documents, activeEntity),
      userComponents,
      userStyles,
    }
  }

  if (activeEntity.kind === 'style') {
    return {
      activeEntity,
      documents,
      userComponents,
      userStyles: upsertEntity(userStyles, activeEntity),
    }
  }

  return {
    activeEntity,
    documents,
    userComponents: upsertEntity(userComponents, activeEntity),
    userStyles,
  }
}

function buildEditorPreviewEntity(
  editorState: EditorState,
  t: ReturnType<typeof useTranslation>['t'],
): LiteWikiEntity {
  const title =
    editorState.kind === 'component'
      ? normalizeComponentEditorTitle(editorState.title) || t('untitledEntry')
      : normalizeTitle(editorState.title) || t('untitledEntry')
  const now = new Date().toISOString()

  if (editorState.kind === 'document') {
    return {
      contentType: editorState.contentType as LiteWikiDocumentContentType,
      createdAt: now,
      id: editorState.id,
      kind: 'document',
      parent: editorState.parent as LiteWikiDocumentPath | null,
      path: editorState.path as LiteWikiDocumentPath,
      source: editorState.source,
      title,
      updatedAt: now,
    }
  }

  if (editorState.kind === 'style') {
    return {
      contentType: 'text/css',
      createdAt: now,
      id: editorState.id,
      kind: 'style',
      parent: null,
      path: editorState.path as LiteWikiLocalStylePath,
      source: editorState.source,
      title,
      updatedAt: now,
    }
  }

  return {
    contentType: editorState.contentType as LiteWikiUserComponentContentType,
    createdAt: now,
    id: editorState.id,
    kind: 'component',
    parent: editorState.parent as LiteWikiUserComponentEntity['parent'],
    path: editorState.path as LiteWikiUserComponentEntity['path'],
    previewSource: editorState.previewSource,
    source: editorState.source,
    title,
    updatedAt: now,
  }
}

function createInitialComponentSource(title: string): string {
  return [
    `export default function ${normalizeComponentExportName(title)}() {`,
    '  return (',
    '    <div></button>',
    '  )',
    '}',
  ].join('\n')
}

function normalizeComponentExportName(title: string): string {
  return (
    title
      .replace(/[^A-Za-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
      .join('') || 'UserComponent'
  )
}

function getEditorDisplayTitle(
  editorState: Pick<EditorState, 'contentType' | 'kind' | 'title'>,
  t: ReturnType<typeof useTranslation>['t'],
): string {
  if (editorState.kind === 'component') {
    const componentTitle = normalizeComponentEditorTitle(editorState.title) || t('untitledEntry')
    return `${componentTitle}${getComponentContentTypeExtension(editorState.contentType as LiteWikiUserComponentContentType)}`
  }

  return normalizeTitle(editorState.title) || t('untitledEntry')
}

function normalizeComponentEditorTitle(title: string): string {
  return normalizeTitle(title).replace(/\.(jsx|tsx)$/i, '')
}

function getDraftComponentPath(
  editorState: Pick<EditorState, 'contentType' | 'kind' | 'path' | 'title'>,
  t: ReturnType<typeof useTranslation>['t'],
): LiteWikiComponentPath {
  try {
    return createDraftComponentPath(editorState, t)
  } catch {
    return editorState.path as LiteWikiComponentPath
  }
}

function createDraftComponentPath(
  editorState: Pick<EditorState, 'contentType' | 'kind' | 'path' | 'title'>,
  t: ReturnType<typeof useTranslation>['t'],
): LiteWikiComponentPath {
  if (editorState.kind !== 'component') {
    throw new Error('仅组件支持文件名路径推导。')
  }

  const componentTitle = normalizeComponentEditorTitle(editorState.title) || t('untitledEntry')
  if (/[\\/]/.test(componentTitle)) {
    throw new Error(t('invalidComponentName'))
  }

  const componentDirectory = getComponentDirectory(editorState.path as LiteWikiComponentPath)
  const extension = getComponentContentTypeExtension(
    editorState.contentType as LiteWikiUserComponentContentType,
  )
  const nextRelativePath = componentDirectory
    ? `${componentDirectory}/${componentTitle}${extension}`
    : `${componentTitle}${extension}`

  return createComponentPath(nextRelativePath)
}

function getComponentDirectory(path: LiteWikiComponentPath): string {
  const relativePath = path.slice(3)
  const pathSegments = relativePath.split('/').filter(Boolean)
  pathSegments.pop()
  return pathSegments.join('/')
}

function isEditorDirty(editorState: EditorState, activeEntity: LiteWikiEntity | null): boolean {
  if (editorState.mode === 'new') return true
  if (!activeEntity) return false
  return (
    editorState.title !== activeEntity.title ||
    editorState.source !== activeEntity.source ||
    (editorState.kind === 'component' &&
      activeEntity.kind === 'component' &&
      editorState.previewSource !== activeEntity.previewSource) ||
    editorState.contentType !== activeEntity.contentType
  )
}

function createNextDocumentName(
  documents: LiteWikiDocument[],
  t: ReturnType<typeof useTranslation>['t'],
): LiteWikiDocumentPath {
  return createUniqueDocumentPath(
    documents.map((document) => document.path),
    suggestUntitledTitle(t),
  )
}

function createNextComponentFileName(
  userComponents: LiteWikiUserComponentEntity[],
  t: ReturnType<typeof useTranslation>['t'],
): string {
  return getComponentFileName(
    createUniqueComponentPath(
      userComponents.map((component) => component.path),
      suggestUntitledComponentTitle(t),
    ),
  )
}

function replaceDocumentWithPathUpdate(
  documents: LiteWikiDocument[],
  nextDocument: LiteWikiDocument,
  originalPath: LiteWikiDocumentPath | null,
): LiteWikiDocument[] {
  if (!originalPath) {
    return [nextDocument, ...documents]
  }

  return documents.map((document) => {
    if (document.path === originalPath) {
      return nextDocument
    }
    if (document.parent === originalPath) {
      return {
        ...document,
        parent: nextDocument.path,
      }
    }
    return document
  })
}

function canLeaveCurrentEditor(
  isDirty: boolean,
  t: ReturnType<typeof useTranslation>['t'],
): boolean {
  return !isDirty || window.confirm(t('confirmDiscardDraft'))
}

function prependUniquePath(
  paths: LiteWikiEntityPath[],
  path: LiteWikiEntityPath,
): LiteWikiEntityPath[] {
  return [path, ...paths.filter((currentPath) => currentPath !== path)]
}

function buildDocumentTreeCollection(
  documents: LiteWikiDocument[],
  t: ReturnType<typeof useTranslation>['t'],
) {
  const rootNode: SidebarTreeNode = {
    value: '__root__',
    icon: 'folder',
    label: '__root__',
    children: [],
  }
  const nodeByPath = new Map<LiteWikiDocumentPath, SidebarTreeNode>()

  for (const document of documents) {
    nodeByPath.set(document.path, {
      value: document.path,
      icon: 'document',
      label: normalizeTitle(document.title) || t('untitledEntry'),
      children: [],
    })
  }

  for (const document of documents) {
    const node = nodeByPath.get(document.path)
    if (!node) {
      continue
    }

    const parentNode =
      document.parent && document.parent !== document.path
        ? (nodeByPath.get(document.parent) ?? null)
        : null

    if (parentNode) {
      parentNode.children = [...(parentNode.children ?? []), node]
      continue
    }

    rootNode.children = [...(rootNode.children ?? []), node]
  }

  return tree.collection({ rootNode })
}

function buildComponentTreeData(
  components: LiteWikiUserComponentEntity[],
  styles: LiteWikiUserStyleEntity[],
) {
  const rootNode: SidebarTreeNode = {
    value: '__root__',
    icon: 'folder',
    label: '__root__',
    children: [],
  }
  const parentByValue = new Map<string, string | null>()
  const nodeByValue = new Map<string, SidebarTreeNode>([[rootNode.value, rootNode]])

  for (const component of [...components].sort((left, right) =>
    left.path.localeCompare(right.path),
  )) {
    const relativePath = component.path.slice(3)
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
    const relativePath = style.path.slice('$:/local/components/'.length)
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

function collectDocumentAncestorPaths(
  path: LiteWikiDocumentPath,
  documentsByPath: Map<LiteWikiDocumentPath, LiteWikiDocument>,
): LiteWikiDocumentPath[] {
  const ancestorPaths: LiteWikiDocumentPath[] = []
  const visitedPaths = new Set<LiteWikiDocumentPath>()
  let currentPath = path

  while (!visitedPaths.has(currentPath)) {
    visitedPaths.add(currentPath)
    const currentDocument = documentsByPath.get(currentPath)
    if (!currentDocument?.parent) {
      break
    }

    ancestorPaths.unshift(currentDocument.parent)
    currentPath = currentDocument.parent
  }

  return ancestorPaths
}

function collectTreeAncestorValues(
  value: string,
  parentByValue: Map<string, string | null>,
): string[] {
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

function findEntityByPath(
  path: LiteWikiEntityPath | null,
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[],
  userStyles: LiteWikiUserStyleEntity[],
): LiteWikiEntity | null {
  if (!path) return null
  return (
    documents.find((document) => document.path === path) ??
    userComponents.find((component) => component.path === path) ??
    userStyles.find((style) => style.path === path) ??
    null
  )
}

function upsertEntity<T extends LiteWikiEntity>(entities: T[], entity: T): T[] {
  const existingIndex = entities.findIndex((currentEntity) => currentEntity.path === entity.path)
  if (existingIndex === -1) {
    return [entity, ...entities]
  }

  const nextEntities = [...entities]
  nextEntities[existingIndex] = entity
  return nextEntities
}
