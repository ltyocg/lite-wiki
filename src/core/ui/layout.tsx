import {CodeEditor} from '$:/core/code-editor.tsx'
import Button from '$:/core/ui/components/Button.tsx'
import LiteWikiLogo from '$:/core/ui/components/LiteWikiLogo.tsx'
import {DocumentRenderer} from '$:/features/wiki/components/DocumentRenderer.tsx'
import {countCharacters, createInitialDraftBody, getContentTypeLabel, getEditorPlaceholder, normalizeTitle} from '$:/features/wiki/lib/wiki-content.ts'
import {
  createComponentPath,
  createDocumentPath,
  createUniqueComponentPath,
  createUniqueDocumentPath,
  getComponentFileName,
  type LiteWikiDocumentPath,
  parseDocumentReference
} from '$:/features/wiki/lib/wiki-paths.ts'
import {createInitialWorkspace, persistWorkspace, suggestUntitledComponentTitle, suggestUntitledTitle} from '$:/features/wiki/lib/wiki-storage.ts'
import type {
  EditorState,
  LiteWikiDocument,
  LiteWikiDocumentContentType,
  LiteWikiEntity,
  LiteWikiEntityPath,
  LiteWikiUserComponentContentType,
  LiteWikiUserComponentEntity,
  WorkspaceAppProps
} from '$:/features/wiki/types.ts'
import * as editable from '@zag-js/editable'
import {normalizeProps, useMachine} from '@zag-js/react'
import * as tree from '@zag-js/tree-view'
import clsx from 'clsx'
import {CheckCircle2, ChevronRight, Component, FileCode2, FilePlus2, FileText, Folder, FolderOpen, HardDrive, Pencil, Save, Trash2, Type, X} from 'lucide-react'
import {type CSSProperties, useEffect, useId, useMemo, useRef, useState} from 'react'
import {useTranslation} from 'react-i18next'
import classes from './layout.module.css'

type DocumentTreeNode = {
  children?: DocumentTreeNode[]
  label: string
  value: string
}

export default function RootLayout({ seeds }: WorkspaceAppProps) {
  const { t } = useTranslation()
  const storageKey = 'lite-wiki:workspace:v5'
  const [initialWorkspace] = useState(() => createInitialWorkspace(storageKey, seeds))
  const [documents, setDocuments] = useState<LiteWikiDocument[]>(initialWorkspace.documents)
  const [userComponents, setUserComponents] = useState<LiteWikiUserComponentEntity[]>(
    initialWorkspace.userComponents,
  )
  const [openEntityPaths, setOpenEntityPaths] = useState<LiteWikiEntityPath[]>(
    initialWorkspace.openEntityPaths,
  )
  const [activeEntityPath, setActiveEntityPath] = useState<LiteWikiEntityPath | null>(
    initialWorkspace.activeEntityPath,
  )
  const [editorState, setEditorState] = useState<EditorState>(() => {
    const initialEntity =
      findEntityByPath(
        initialWorkspace.activeEntityPath,
        initialWorkspace.documents,
        initialWorkspace.userComponents,
      ) ??
      initialWorkspace.documents[0] ??
      initialWorkspace.userComponents[0] ??
      null

    return initialEntity
      ? buildEditorState(initialEntity)
      : createNewEditorState({
          id: createNextDocumentName(initialWorkspace.documents, t),
          kind: 'document',
          t,
        })
  })
  const entityMap = useMemo(() => {
    const nextMap = new Map<LiteWikiEntityPath, LiteWikiEntity>()
    for (const document of documents) nextMap.set(document.path, document)
    for (const component of userComponents) nextMap.set(component.path, component)
    return nextMap
  }, [documents, userComponents])

  const activeEntity = activeEntityPath ? (entityMap.get(activeEntityPath) ?? null) : null
  const isDirty = isEditorDirty(editorState, activeEntity)
  const previewWorkspace = useMemo(
    () => buildPreviewWorkspace(documents, userComponents, editorState, t),
    [documents, editorState, t, userComponents],
  )
  const knownDocumentPaths = useMemo(
    () =>
      new Set<LiteWikiDocumentPath>(previewWorkspace.documents.map((document) => document.path)),
    [previewWorkspace.documents],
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
  const characterCountLabel = t('characterCount', { count: countCharacters(editorState.source) })
  const currentTitle = normalizeTitle(editorState.title) || t('untitledEntry')
  const currentEntityKindLabel =
    editorState.kind === 'component' ? t('entityKindComponent') : t('entityKindDocument')
  const currentEntitySourceLabel = activeEntity?.system ? t('seedEntity') : t('localEntity')
  const titleEditableId = useId()
  const documentTreeId = useId()
  const titleEditable = editable.connect(
    useMachine(editable.machine, {
      id: titleEditableId,
      activationMode: 'none',
      edit: true,
      placeholder: {
        edit: t('titlePlaceholder'),
        preview: t('titlePlaceholder'),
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
  const [expandedDocumentPaths, setExpandedDocumentPaths] = useState<string[]>(() =>
    documentTreeCollection.getBranchValues(),
  )
  const previousActiveDocumentPathRef = useRef<LiteWikiDocumentPath | null>(null)
  const CurrentEntityIcon = editorState.kind === 'component' ? Component : FileText
  const WorkspaceStatusIcon = isDirty ? Pencil : CheckCircle2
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
      label: editorState.path,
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
    if (activeEntityPath === editorState.path && editorState.mode === 'new') {
      return
    }

    if (!activeEntityPath) {
      const fallbackEntity = documents[0] ?? userComponents[0] ?? null
      if (fallbackEntity) {
        setActiveEntityPath(fallbackEntity.path)
      } else {
        const nextDraft = createNewEditorState({
          id: createNextDocumentName(documents, t),
          kind: 'document',
          t,
        })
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
    setEditorState(nextEditorState)
    setActiveEntityPath(nextEditorState.path)
    setOpenEntityPaths((currentPaths) => prependUniquePath(currentPaths, nextEditorState.path))
  }

  const openEntity = (path: LiteWikiEntityPath) => {
    if (!canLeaveCurrentEditor(isDirty, t)) return

    const existingEntity = entityMap.get(path)
    if (existingEntity) {
      setActiveEntityPath(path)
      setOpenEntityPaths((currentPaths) => prependUniquePath(currentPaths, path))
      return
    }

    const missingDocumentReference = parseDocumentReference(path)
    if (missingDocumentReference) {
      createDocument({
        id: missingDocumentReference.path,
        title: missingDocumentReference.path,
      })
    }
  }

  const saveEntity = () => {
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

      persistWorkspace(storageKey, {
        documents: nextDocuments,
        userComponents,
      })
      setDocuments(nextDocuments)
      setActiveEntityPath(nextDocument.path)
      setOpenEntityPaths((currentPaths) =>
        prependUniquePath(
          currentPaths.map((path) =>
            path === originalPath ? nextDocument.path : path,
          ) as LiteWikiEntityPath[],
          nextDocument.path,
        ),
      )
      setEditorState(buildEditorState(nextDocument))
      return
    }

    const nextComponent: LiteWikiUserComponentEntity = {
      contentType: editorState.contentType as LiteWikiUserComponentContentType,
      createdAt: activeEntity?.kind === 'component' ? activeEntity.createdAt : now,
      id: editorState.id,
      kind: 'component',
      parent: editorState.parent as LiteWikiUserComponentEntity['parent'],
      path: editorState.path as LiteWikiUserComponentEntity['path'],
      source: editorState.source,
      ...(activeEntity?.system ? { system: true } : {}),
      title,
      updatedAt: now,
    }
    const nextUserComponents =
      editorState.mode === 'new'
        ? [nextComponent, ...userComponents]
        : userComponents.map((component) =>
            component.path === nextComponent.path ? nextComponent : component,
          )

    persistWorkspace(storageKey, {
      documents,
      userComponents: nextUserComponents,
    })
    setUserComponents(nextUserComponents)
    setActiveEntityPath(nextComponent.path)
    setOpenEntityPaths((currentPaths) => prependUniquePath(currentPaths, nextComponent.path))
    setEditorState(buildEditorState(nextComponent))
  }

  const cancelEditing = () => {
    if (editorState.mode === 'new') {
      const nextOpenPaths = openEntityPaths.filter((path) => path !== editorState.path)
      setOpenEntityPaths(nextOpenPaths)
      setActiveEntityPath(nextOpenPaths[0] ?? documents[0]?.path ?? userComponents[0]?.path ?? null)
      return
    }

    if (activeEntity) {
      setEditorState(buildEditorState(activeEntity))
    }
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
    const nextOpenPaths = openEntityPaths.filter((path) => path !== targetEntity.path)

    persistWorkspace(storageKey, {
      documents: nextDocuments,
      userComponents: nextUserComponents,
    })
    setDocuments(nextDocuments)
    setUserComponents(nextUserComponents)
    setOpenEntityPaths(nextOpenPaths)
    setActiveEntityPath(
      nextOpenPaths[0] ?? nextDocuments[0]?.path ?? nextUserComponents[0]?.path ?? null,
    )
  }
  const activeDocumentPath = activeEntity?.kind === 'document' ? activeEntity.path : null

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

  const documentTreeApi = tree.connect(
    useMachine(tree.machine, {
      id: documentTreeId,
      collection: documentTreeCollection,
      expandOnClick: false,
      expandedValue: expandedDocumentPaths,
      selectedValue: activeDocumentPath ? [activeDocumentPath] : [],
      onExpandedChange: ({ expandedValue }) => setExpandedDocumentPaths(expandedValue),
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
  const documentTreeNodes = documentTreeCollection.getNodeChildren(
    documentTreeCollection.rootNode,
  ) as DocumentTreeNode[]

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
          <Button onClick={() => createDocument()}>
            <FilePlus2 aria-hidden="true" />
            <span>{t('newEntry')}</span>
          </Button>
          <Button
            onClick={() => {
              if (!canLeaveCurrentEditor(isDirty, t)) return
              const nextEditorState = createNewEditorState({
                id: createNextComponentFileName(userComponents, t),
                kind: 'component',
                t,
              })
              setEditorState(nextEditorState)
              setActiveEntityPath(nextEditorState.path)
              setOpenEntityPaths((currentPaths) =>
                prependUniquePath(currentPaths, nextEditorState.path),
              )
            }}
          >
            <Component aria-hidden="true" />
            <span>{t('newComponent')}</span>
          </Button>
        </div>
        <div className={classes.sidebarBody}>
          <section {...documentTreeApi.getRootProps()} className={classes.sidebarSection}>
            <div className={classes.sidebarSectionHeader}>
              <p {...documentTreeApi.getLabelProps()} className={classes.sidebarSectionTitle}>
                <FolderOpen className={classes.inlineIcon} aria-hidden="true" />
                <span>{t('documentsLabel')}</span>
              </p>
              <span className={classes.sidebarSectionMeta}>
                <FileText className={classes.inlineIcon} aria-hidden="true" />
                <span>{t('documentCount', { count: sidebarDocuments.length })}</span>
              </span>
            </div>
            <div {...documentTreeApi.getTreeProps()} className={classes.documentTree}>
              {documentTreeNodes.map((node, index) => (
                <DocumentTreeNodeView
                  key={node.value}
                  api={documentTreeApi}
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
            <span className={clsx(classes.statusPill, isDirty ? classes.isDirty : classes.isClean)}>
              <WorkspaceStatusIcon className={classes.inlineIcon} aria-hidden="true" />
              <span>{isDirty ? t('workspaceDirty') : t('workspaceReady')}</span>
            </span>
          </div>
        </header>

        <div className={classes.workspaceBody}>
          <div className={classes.pageColumn}>
            <div className={classes.pageHero}>
              <div className={classes.pageHeroCopy}>
                <div {...titleEditable.getRootProps()} className={classes.titleField}>
                  <label {...titleEditable.getLabelProps()} className={classes.visuallyHidden}>
                    {t('titleLabel')}
                  </label>
                  <div {...titleEditable.getAreaProps()} className={classes.titleFieldRow}>
                    <input {...titleEditable.getInputProps()} className={classes.pageTitleInput} />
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
                        <Save aria-hidden="true" />
                        <span>{t('save')}</span>
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className={classes.metaPills}>
              {pageMetaItems.map(({ icon: Icon, key, label }) => (
                <span key={key} className={classes.metaPill}>
                  <Icon className={classes.inlineIcon} aria-hidden="true" />
                  <span>{label}</span>
                </span>
              ))}
              <span className={clsx(classes.metaPill, isDirty ? classes.isDirty : classes.isClean)}>
                <WorkspaceStatusIcon className={classes.inlineIcon} aria-hidden="true" />
                <span>{isDirty ? t('workspaceDirty') : t('workspaceReady')}</span>
              </span>
            </div>

            <div className={classes.pageSplit}>
              <div className={classes.editorShell}>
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

              <section className={classes.previewPanel}>
                <div className={classes.previewSurface} data-lite-wiki-preview-surface="">
                  <DocumentRenderer
                    entity={previewWorkspace.activeEntity}
                    knownDocumentPaths={knownDocumentPaths}
                    openDocument={openEntity}
                    userComponents={previewWorkspace.userComponents}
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

function DocumentTreeNodeView({
  api,
  indexPath,
  node,
}: {
  api: tree.Api
  indexPath: number[]
  node: DocumentTreeNode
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
            <DocumentTreeNodeView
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
      <FileText className={classes.documentTreeNodeIcon} aria-hidden="true" />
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
    source: entity.source,
    title: entity.title,
  }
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
    contentType: options.kind === 'component' ? 'text/tsx' : 'text/mdx',
    id: options.id,
    kind: options.kind,
    mode: 'new',
    originalPath: null,
    parent: null,
    path:
      options.kind === 'component'
        ? createComponentPath(options.id)
        : createDocumentPath(options.id),
    source:
      options.kind === 'component'
        ? createInitialComponentSource(title)
        : createInitialDraftBody(title, options.t),
    title,
  }
}

function buildPreviewWorkspace(
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[],
  editorState: EditorState,
  t: ReturnType<typeof useTranslation>['t'],
): {
  activeEntity: LiteWikiEntity
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
} {
  const activeEntity = buildEditorPreviewEntity(editorState, t)

  if (activeEntity.kind === 'document') {
    return {
      activeEntity,
      documents: upsertEntity(documents, activeEntity),
      userComponents,
    }
  }

  return {
    activeEntity,
    documents,
    userComponents: upsertEntity(userComponents, activeEntity),
  }
}

function buildEditorPreviewEntity(
  editorState: EditorState,
  t: ReturnType<typeof useTranslation>['t'],
): LiteWikiEntity {
  const title = normalizeTitle(editorState.title) || t('untitledEntry')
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

  return {
    contentType: editorState.contentType as LiteWikiUserComponentContentType,
    createdAt: now,
    id: editorState.id,
    kind: 'component',
    parent: editorState.parent as LiteWikiUserComponentEntity['parent'],
    path: editorState.path as LiteWikiUserComponentEntity['path'],
    source: editorState.source,
    title,
    updatedAt: now,
  }
}

function createInitialComponentSource(title: string): string {
  const componentName = normalizeComponentExportName(title)
  const label = JSON.stringify(title)

  return [
    `export default function ${componentName}() {`,
    '  return (',
    '    <button type="button" className="lw-demo-button">',
    '      <span className="lw-demo-button__icon">•</span>',
    `      <span>${label}</span>`,
    '      <span className="lw-demo-button__arrow">→</span>',
    '    </button>',
    '  )',
    '}',
  ].join('\n')
}

function normalizeComponentExportName(title: string): string {
  const normalized = title
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join('')

  return normalized || 'UserComponent'
}

function isEditorDirty(editorState: EditorState, activeEntity: LiteWikiEntity | null): boolean {
  if (editorState.mode === 'new') {
    return true
  }

  if (!activeEntity) {
    return false
  }

  return (
    editorState.title !== activeEntity.title ||
    editorState.source !== activeEntity.source ||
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
  const rootNode: DocumentTreeNode = {
    value: '__root__',
    label: '__root__',
    children: [],
  }
  const nodeByPath = new Map<LiteWikiDocumentPath, DocumentTreeNode>()

  for (const document of documents) {
    nodeByPath.set(document.path, {
      value: document.path,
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

function findEntityByPath(
  path: LiteWikiEntityPath | null,
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[],
): LiteWikiEntity | null {
  if (!path) return null
  return (
    documents.find((document) => document.path === path) ??
    userComponents.find((component) => component.path === path) ??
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
