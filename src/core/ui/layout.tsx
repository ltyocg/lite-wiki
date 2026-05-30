import {CodeEditor} from '$:/core/code-editor.tsx'
import {addAdoptStyleSheet} from '$:/core/style-registry.ts'
import useColorScheme, {type ColorScheme} from '$:/core/ui/hooks/useColorScheme.ts'
import {DocumentRenderer} from '$:/features/wiki/components/DocumentRenderer.tsx'
import {countCharacters, createInitialDraftBody, getContentTypeLabel, getContentTypeOptions, getEditorPlaceholder, getEntityIcon, normalizeTitle} from '$:/features/wiki/lib/wiki-content.ts'
import {createComponentPath, createDocumentPath, type LiteWikiDocumentPath, parseDocumentReference} from '$:/features/wiki/lib/wiki-paths.ts'
import {createDraftDocumentId, createInitialWorkspace, persistWorkspace, suggestUntitledComponentTitle, suggestUntitledTitle} from '$:/features/wiki/lib/wiki-storage.ts'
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
import {Collapsible} from '@ark-ui/react/collapsible'
import {Field} from '@ark-ui/react/field'
import {ScrollArea} from '@ark-ui/react/scroll-area'
import {Tabs} from '@ark-ui/react/tabs'
import {clsx} from 'clsx'
import {type ChangeEvent, type ReactNode, startTransition, useDeferredValue, useEffect, useMemo, useState} from 'react'
import {useTranslation} from 'react-i18next'
import stylesheet from './layout-shared.css' with {type: 'css'}
import classes from './layout.module.css'

addAdoptStyleSheet(stylesheet)
export default function RootLayout({components, seeds, site}: WorkspaceAppProps) {
  const {t, i18n} = useTranslation()
  const [, userColorScheme] = useColorScheme()
  const [initialWorkspace] = useState(() => createInitialWorkspace(site.storageKey, seeds, components))
  const [documents, setDocuments] = useState<LiteWikiDocument[]>(initialWorkspace.documents)
  const [userComponents, setUserComponents] = useState<LiteWikiUserComponentEntity[]>(initialWorkspace.userComponents)
  const [openEntityPaths, setOpenEntityPaths] = useState<LiteWikiEntityPath[]>(initialWorkspace.openEntityPaths)
  const [activeEntityPath, setActiveEntityPath] = useState<LiteWikiEntityPath | null>(initialWorkspace.activeEntityPath)
  const [searchQuery, setSearchQuery] = useState('')
  const [editorState, setEditorState] = useState<EditorState>(() => {
    const initialEntity = findEntityByPath(
      initialWorkspace.activeEntityPath,
      initialWorkspace.documents,
      initialWorkspace.userComponents
    ) ?? initialWorkspace.documents[0] ?? initialWorkspace.userComponents[0] ?? null

    return initialEntity
      ? buildEditorState(initialEntity)
      : createNewEditorState({
        id: createDraftDocumentId(initialWorkspace.documents, initialWorkspace.userComponents),
        kind: 'document',
        t
      })
  })
  const deferredSearchQuery = useDeferredValue(searchQuery)

  const entityMap = useMemo(() => {
    const nextMap = new Map<LiteWikiEntityPath, LiteWikiEntity>()
    for (const document of documents) nextMap.set(document.path, document)
    for (const component of userComponents) nextMap.set(component.path, component)
    return nextMap
  }, [documents, userComponents])

  const activeEntity = activeEntityPath ? entityMap.get(activeEntityPath) ?? null : null
  const filteredDocuments = documents.filter((document) => matchesEntity(document, deferredSearchQuery))
  const filteredUserComponents = userComponents.filter((component) => matchesEntity(component, deferredSearchQuery))
  const isDirty = isEditorDirty(editorState, activeEntity)
  const previewWorkspace = useMemo(
    () => buildPreviewWorkspace(documents, userComponents, editorState, t),
    [documents, editorState, t, userComponents]
  )
  const knownDocumentPaths = useMemo(
    () => new Set<LiteWikiDocumentPath>(previewWorkspace.documents.map((document) => document.path)),
    [previewWorkspace.documents]
  )
  const openEntities = useMemo(
    () => openEntityPaths
      .map((path) => (
        editorState.mode === 'new' && editorState.path === path
          ? buildEditorPreviewEntity(editorState, t)
          : entityMap.get(path) ?? null
      ))
      .filter((entity): entity is LiteWikiEntity => entity !== null),
    [editorState, entityMap, openEntityPaths, t]
  )

  const documentCountLabel = t('documentCount', {count: documents.length})
  const componentCountLabel = t('componentCount', {count: userComponents.length})
  const openEntryCountLabel = t('openEntryCount', {count: openEntities.length})
  const characterCountLabel = t('characterCount', {count: countCharacters(editorState.source)})
  const dateFormatter = new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'short'
  })
  const currentTitle = normalizeTitle(editorState.title) || t('untitledEntry')
  const currentEntityKindLabel = editorState.kind === 'component' ? t('entityKindComponent') : t('entityKindDocument')
  const currentEntitySourceLabel = activeEntity?.system ? t('seedEntity') : t('localEntity')
  const currentMetaLabel = activeEntity
    ? t('updatedAt', {value: dateFormatter.format(new Date(activeEntity.updatedAt))})
    : t('editorDraftSavedLocally')
  const pageIcon = getEntityIcon(activeEntity ?? {
    kind: editorState.kind,
    system: false,
    title: currentTitle
  })
  const pageMetaItems = [
    currentEntityKindLabel,
    getContentTypeLabel(t, editorState.contentType),
    editorState.path,
    currentEntitySourceLabel,
    characterCountLabel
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
          id: createDraftDocumentId(documents, userComponents),
          kind: 'document',
          t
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

    setEditorState((currentState) => (
      currentState.mode === 'edit' && currentState.originalPath === nextEntity.path
        ? currentState
        : buildEditorState(nextEntity)
    ))
  }, [activeEntityPath, documents, editorState.mode, editorState.originalPath, editorState.path, entityMap, t, userComponents])

  const createDocument = (options?: { id?: string; title?: string }) => {
    if (!canLeaveCurrentEditor(isDirty, t)) return

    const id = options?.id ?? createDraftDocumentId(documents, userComponents)
    const nextEditorState = createNewEditorState({
      id,
      kind: 'document',
      title: options?.title,
      t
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
        id: missingDocumentReference.id,
        title: missingDocumentReference.id
      })
    }
  }

  const saveEntity = () => {
    const title = normalizeTitle(editorState.title) || t('untitledEntry')
    const now = new Date().toISOString()

    if (editorState.kind === 'document') {
      const nextDocument: LiteWikiDocument = {
        contentType: editorState.contentType as LiteWikiDocumentContentType,
        createdAt: activeEntity?.kind === 'document' ? activeEntity.createdAt : now,
        id: editorState.id,
        kind: 'document',
        parent: editorState.parent as LiteWikiDocumentPath | null,
        path: editorState.path as LiteWikiDocumentPath,
        source: editorState.source,
        ...(activeEntity?.system ? {system: true} : {}),
        title,
        updatedAt: now
      }
      const nextDocuments = editorState.mode === 'new'
        ? [nextDocument, ...documents]
        : documents.map((document) => document.path === nextDocument.path ? nextDocument : document)

      persistWorkspace(site.storageKey, {
        documents: nextDocuments,
        userComponents
      })
      setDocuments(nextDocuments)
      setActiveEntityPath(nextDocument.path)
      setOpenEntityPaths((currentPaths) => prependUniquePath(currentPaths, nextDocument.path))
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
      ...(activeEntity?.system ? {system: true} : {}),
      title,
      updatedAt: now
    }
    const nextUserComponents = editorState.mode === 'new'
      ? [nextComponent, ...userComponents]
      : userComponents.map((component) => component.path === nextComponent.path ? nextComponent : component)

    persistWorkspace(site.storageKey, {
      documents,
      userComponents: nextUserComponents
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

    if (!window.confirm(t('confirmDeleteEntry', {title: targetEntity.title}))) {
      return
    }

    const nextDocuments = targetEntity.kind === 'document'
      ? documents.filter((document) => document.path !== targetEntity.path)
      : documents
    const nextUserComponents = targetEntity.kind === 'component'
      ? userComponents.filter((component) => component.path !== targetEntity.path)
      : userComponents
    const nextOpenPaths = openEntityPaths.filter((path) => path !== targetEntity.path)

    persistWorkspace(site.storageKey, {
      documents: nextDocuments,
      userComponents: nextUserComponents
    })
    setDocuments(nextDocuments)
    setUserComponents(nextUserComponents)
    setOpenEntityPaths(nextOpenPaths)
    setActiveEntityPath(nextOpenPaths[0] ?? nextDocuments[0]?.path ?? nextUserComponents[0]?.path ?? null)
  }

  return (
    <main className={classes.main}>
      <aside className={classes.sidebar}>
        <div className={classes.sidebarHeader}>
          <div className={classes.sidebarBrand}>
            <span className={classes.sidebarBrandMark}>L</span>
            <div className={classes.sidebarBrandCopy}>
              <p className={classes.eyebrow}>{t('workspaceProjectLabel')}</p>
              <h1 className={classes.sidebarTitle}>{site.title}</h1>
            </div>
          </div>
          <button type="button" className={classes.primaryButton} onClick={() => createDocument()}>
            {t('newEntry')}
          </button>
          <button
            type="button"
            className={classes.ghostButton}
            onClick={() => {
              if (!canLeaveCurrentEditor(isDirty, t)) return
              const nextEditorState = createNewEditorState({
                id: createDraftDocumentId(documents, userComponents),
                kind: 'component',
                t
              })
              setEditorState(nextEditorState)
              setActiveEntityPath(nextEditorState.path)
              setOpenEntityPaths((currentPaths) => prependUniquePath(currentPaths, nextEditorState.path))
            }}
          >{t('newComponent')}</button>
        </div>
        <div className={classes.sidebarSummary}>
          <span>{documentCountLabel}</span>
          <span>{componentCountLabel}</span>
        </div>
        <Field.Root className={clsx(classes.field, classes.sidebarSearch)}>
          <Field.Label className={classes.fieldLabel}>{t('searchEntries')}</Field.Label>
          <div className={classes.searchShell}>
            <Field.Input
              className={classes.input}
              value={searchQuery}
              placeholder={t('searchPlaceholder')}
              onChange={(event) => {
                const nextValue = event.currentTarget.value
                startTransition(() => setSearchQuery(nextValue))
              }}
            />
            {searchQuery && (
              <button type="button" className={classes.ghostButton} onClick={() => setSearchQuery('')}>
                {t('clearSearch')}
              </button>
            )}
          </div>
        </Field.Root>
        <ScrollArea.Root className={classes.scrollArea}>
          <ScrollArea.Viewport className={classes.scrollAreaViewport}>
            <ScrollArea.Content className={classes.scrollAreaContent}>
              <SidebarSection
                count={filteredDocuments.length}
                defaultOpen={true}
                title={t('documentsLabel')}
              >
                <EntityList
                  activeEntityPath={activeEntityPath}
                  emptyLabel={t('noMatchedDocuments')}
                  entities={sortEntitiesByTitle(filteredDocuments)}
                  onOpenEntity={openEntity}
                  t={t}
                />
              </SidebarSection>

              <SidebarSection
                count={filteredUserComponents.length}
                defaultOpen={true}
                title={t('componentsLabel')}
              >
                <EntityList
                  activeEntityPath={activeEntityPath}
                  emptyLabel={t('noMatchedComponents')}
                  entities={sortEntitiesByTitle(filteredUserComponents)}
                  onOpenEntity={openEntity}
                  t={t}
                />
              </SidebarSection>
            </ScrollArea.Content>
          </ScrollArea.Viewport>
          <ScrollArea.Scrollbar className={classes.scrollbar} orientation="vertical">
            <ScrollArea.Thumb className={classes.scrollbarThumb}/>
          </ScrollArea.Scrollbar>
        </ScrollArea.Root>
        <div className={classes.sidebarFooter}>
          <span>{openEntryCountLabel}</span>
          <span>{t('modeSingleHtmlLocalDrafts')}</span>
        </div>
      </aside>
      <section className={classes.workspace}>
        <header className={classes.topbar}>
          <div className={classes.breadcrumbs}>
            <span className={classes.breadcrumb}>{site.title}</span>
            <span className={classes.breadcrumbSeparator}>/</span>
            <span className={classes.breadcrumb}>{currentEntityKindLabel}</span>
            <span className={classes.breadcrumbSeparator}>/</span>
            <span className={clsx(classes.breadcrumb, classes.breadcrumbCurrent)}>{currentTitle}</span>
          </div>

          <div className={classes.topbarActions}>
            <span className={clsx(classes.statusPill, isDirty ? classes.isDirty : classes.isClean)}>
              {isDirty ? t('workspaceDirty') : t('workspaceReady')}
            </span>
            <button type="button" className={classes.ghostButton} onClick={cancelEditing}>
              {t('cancel')}
            </button>
            <button type="button" className={clsx(classes.ghostButton, classes.ghostButtonDanger)} onClick={deleteEntity}>
              {t('delete')}
            </button>
            <button type="button" className={classes.primaryButton} onClick={saveEntity}>
              {t('save')}
            </button>
          </div>
        </header>

        <div className={classes.workspaceBody}>
          <div className={classes.pageColumn}>
            <div className={classes.pageCanvas}>
              <div className={classes.pageHero}>
                <div className={classes.pageIcon}>{pageIcon}</div>
                <div className={classes.pageHeroCopy}>
                  <p className={classes.eyebrow}>
                    {editorState.mode === 'new'
                      ? editorState.kind === 'component'
                        ? t('editorNewComponent')
                        : t('editorNewEntry')
                      : editorState.kind === 'component'
                        ? t('editorEditComponent')
                        : t('editorEditEntry')}
                  </p>
                  <Field.Root className={classes.titleField}>
                    <Field.Label className={classes.visuallyHidden}>{t('titleLabel')}</Field.Label>
                    <Field.Input
                      className={classes.pageTitleInput}
                      value={editorState.title}
                      placeholder={t('titlePlaceholder')}
                      onChange={(event) => setEditorState({
                        ...editorState,
                        title: event.currentTarget.value
                      })}
                    />
                  </Field.Root>
                </div>
              </div>

              <div className={classes.metaPills}>
                {pageMetaItems.map((item) => (
                  <span key={item} className={classes.metaPill}>{item}</span>
                ))}
                <span className={clsx(classes.metaPill, isDirty ? classes.isDirty : classes.isClean)}>
                  {isDirty ? t('workspaceDirty') : t('workspaceReady')}
                </span>
              </div>

              <div className={classes.editorShell}>
                <div className={classes.editorShellHeader}>
                  <div>
                    <p className={classes.eyebrow}>{t('pageContent')}</p>
                    <h2 className={classes.sectionTitle}>{currentTitle}</h2>
                  </div>
                  <span className={classes.editorShellMeta}>{currentMetaLabel}</span>
                </div>

                <div className={classes.editorFrame}>
                  <CodeEditor
                    ariaLabel={t('entryEditorAriaLabel')}
                    contentType={editorState.contentType}
                    minHeight="calc(var(--size-px-14) + var(--size-px-13))"
                    placeholder={getEditorPlaceholder(t, editorState.contentType)}
                    value={editorState.source}
                    onChange={(value) => setEditorState({
                      ...editorState,
                      source: value
                    })}
                  />
                </div>
              </div>
            </div>
          </div>

          <aside className={classes.sidePanel}>
            <Tabs.Root className={classes.sideTabs} defaultValue="info">
              <Tabs.List className={classes.sideTabsList}>
                <Tabs.Trigger className={classes.sideTabsTrigger} value="info">
                  {t('pageInfo')}
                </Tabs.Trigger>
                <Tabs.Trigger className={classes.sideTabsTrigger} value="preview">
                  {t('pagePreview')}
                </Tabs.Trigger>
                <Tabs.Indicator className={classes.sideTabsIndicator}/>
              </Tabs.List>

              <Tabs.Content className={classes.sideTabsContent} value="info">
                <ScrollArea.Root className={classes.sideScroll}>
                  <ScrollArea.Viewport className={classes.sideScrollViewport}>
                    <ScrollArea.Content className={classes.sideScrollContent}>
                      <section className={classes.sideSection}>
                        <p className={classes.sideSectionLabel}>{t('pageSettings')}</p>
                        <div className={classes.sideStack}>
                          <Field.Root className={classes.field}>
                            <Field.Label className={classes.fieldLabel}>{t('contentTypeLabel')}</Field.Label>
                            <Field.Select
                              className={classes.select}
                              value={editorState.contentType}
                              onChange={(event: ChangeEvent<HTMLSelectElement>) => setEditorState({
                                ...editorState,
                                contentType: event.currentTarget.value as EditorState['contentType']
                              })}
                            >
                              {getContentTypeOptions(editorState).map((option) => (
                                <option key={option.value} value={option.value}>
                                  {getContentTypeLabel(t, option.value)}
                                </option>
                              ))}
                            </Field.Select>
                          </Field.Root>
                        </div>
                      </section>

                      <section className={classes.sideSection}>
                        <p className={classes.sideSectionLabel}>{t('workspacePreferences')}</p>
                        <div className={classes.sideStack}>
                          <Field.Root className={classes.field}>
                            <Field.Label className={classes.fieldLabel}>{t('themeLabel')}</Field.Label>
                            <Field.Select
                              className={classes.select}
                              value={userColorScheme.value ?? 'system'}
                              onChange={({currentTarget}) => userColorScheme.set(
                                currentTarget.value === 'system' ? undefined : currentTarget.value as ColorScheme
                              )}
                            >
                              <option value="system">{t('themeOptionSystem')}</option>
                              <option value="light">{t('themeOptionLight')}</option>
                              <option value="dark">{t('themeOptionDark')}</option>
                            </Field.Select>
                          </Field.Root>

                          <Field.Root className={classes.field}>
                            <Field.Label className={classes.fieldLabel}>{t('languageLabel')}</Field.Label>
                            <Field.Select
                              className={classes.select}
                              value={i18n.resolvedLanguage ?? i18n.language}
                              onChange={(event: ChangeEvent<HTMLSelectElement>) => void i18n.changeLanguage(event.currentTarget.value)}
                            >
                              <option value="zh-CN">{t('languageOptionZhCN')}</option>
                              <option value="en">{t('languageOptionEn')}</option>
                            </Field.Select>
                          </Field.Root>
                        </div>
                      </section>

                      <section className={classes.sideSection}>
                        <p className={classes.sideSectionLabel}>{t('openPages')}</p>
                        <OpenPageList
                          activeEntityPath={activeEntityPath}
                          entities={openEntities}
                          onOpenEntity={openEntity}
                          t={t}
                        />
                      </section>

                      <section className={classes.sideSection}>
                        <p className={classes.sideSectionLabel}>{t('pageInfo')}</p>
                        <div className={classes.sideNote}>{editorState.path}</div>
                        <div className={classes.sideNote}>{currentEntityKindLabel}</div>
                        <div className={classes.sideNote}>{currentEntitySourceLabel}</div>
                        <div className={classes.sideNote}>
                          {activeEntity
                            ? t('createdAt', {value: dateFormatter.format(new Date(activeEntity.createdAt))})
                            : t('editorDraftSavedLocally')}
                        </div>
                        <div className={classes.sideNote}>{currentMetaLabel}</div>
                        <div className={classes.sideNote}>{characterCountLabel}</div>
                      </section>
                    </ScrollArea.Content>
                  </ScrollArea.Viewport>
                  <ScrollArea.Scrollbar className={classes.scrollbar} orientation="vertical">
                    <ScrollArea.Thumb className={classes.scrollbarThumb}/>
                  </ScrollArea.Scrollbar>
                </ScrollArea.Root>
              </Tabs.Content>

              <Tabs.Content className={classes.sideTabsContent} value="preview">
                <ScrollArea.Root className={classes.sideScroll}>
                  <ScrollArea.Viewport className={classes.sideScrollViewport}>
                    <ScrollArea.Content className={classes.sideScrollContent}>
                      <div className={classes.sideSection}>
                        <p className={classes.sideSectionLabel}>{t('artifactPreview')}</p>
                      </div>
                      <div className={classes.previewSurface} data-lite-wiki-preview-surface="">
                        <DocumentRenderer
                          entity={previewWorkspace.activeEntity}
                          knownDocumentPaths={knownDocumentPaths}
                          openDocument={openEntity}
                          userComponents={previewWorkspace.userComponents}
                        />
                      </div>
                    </ScrollArea.Content>
                  </ScrollArea.Viewport>
                  <ScrollArea.Scrollbar className={classes.scrollbar} orientation="vertical">
                    <ScrollArea.Thumb className={classes.scrollbarThumb}/>
                  </ScrollArea.Scrollbar>
                </ScrollArea.Root>
              </Tabs.Content>
            </Tabs.Root>
          </aside>
        </div>
      </section>
    </main>
  )
}

function SidebarSection({children, count, defaultOpen, title}: {
  children: ReactNode
  count: number
  defaultOpen: boolean
  title: string
}) {
  return (
    <Collapsible.Root className={classes.sidebarSection} defaultOpen={defaultOpen}>
      <Collapsible.Trigger className={classes.sidebarSectionTrigger}>
        <div>
          <h3>{title}</h3>
          <p>{count}</p>
        </div>
        <Collapsible.Indicator className={classes.sidebarSectionIndicator}>
          ▾
        </Collapsible.Indicator>
      </Collapsible.Trigger>
      <Collapsible.Content className={classes.sidebarSectionContent}>
        {children}
      </Collapsible.Content>
    </Collapsible.Root>
  )
}

function EntityList({activeEntityPath, emptyLabel, entities, onOpenEntity, t}: {
  activeEntityPath: LiteWikiEntityPath | null
  emptyLabel: string
  entities: LiteWikiEntity[]
  onOpenEntity: (path: LiteWikiEntityPath) => void
  t: ReturnType<typeof useTranslation>['t']
}) {
  if (entities.length === 0) {
    return <p className={classes.emptyCopy}>{emptyLabel}</p>
  }

  return (
    <div className={classes.documentList}>
      {entities.map((entity) => (
        <button
          key={entity.path}
          type="button"
          className={clsx(classes.documentListItem, activeEntityPath === entity.path && classes.isActive)}
          onClick={() => onOpenEntity(entity.path)}
        >
          <span className={classes.documentListIcon}>{getEntityIcon(entity)}</span>
          <span className={classes.documentListBody}>
            <strong>{entity.title}</strong>
            <small>{entity.system ? t('seedEntity') : entity.path}</small>
          </span>
        </button>
      ))}
    </div>
  )
}

function OpenPageList({activeEntityPath, entities, onOpenEntity, t}: {
  activeEntityPath: LiteWikiEntityPath | null
  entities: LiteWikiEntity[]
  onOpenEntity: (path: LiteWikiEntityPath) => void
  t: ReturnType<typeof useTranslation>['t']
}) {
  if (entities.length === 0) {
    return <p className={classes.emptyCopy}>{t('noOpenPages')}</p>
  }

  return (
    <div className={classes.openPages}>
      {entities.map((entity) => (
        <button
          key={entity.path}
          type="button"
          className={clsx(classes.openPagesItem, activeEntityPath === entity.path && classes.isActive)}
          onClick={() => onOpenEntity(entity.path)}
        >
          <span className={classes.openPagesIcon}>{getEntityIcon(entity)}</span>
          <span className={classes.openPagesLabel}>{entity.title}</span>
        </button>
      ))}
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
    title: entity.title
  }
}

function createNewEditorState(options: {
  id: string
  kind: LiteWikiEntity['kind']
  t: ReturnType<typeof useTranslation>['t']
  title?: string
}): EditorState {
  const title = normalizeTitle(
    options.title
    ?? (options.kind === 'component'
      ? suggestUntitledComponentTitle(options.t)
      : suggestUntitledTitle(options.t))
  ) || options.t('untitledEntry')

  return {
    contentType: options.kind === 'component' ? 'text/tsx' : 'text/mdx',
    id: options.id,
    kind: options.kind,
    mode: 'new',
    originalPath: null,
    parent: null,
    path: options.kind === 'component' ? createComponentPath(options.id) : createDocumentPath(options.id),
    source: options.kind === 'component'
      ? createInitialComponentSource(title)
      : createInitialDraftBody(title, options.t),
    title
  }
}

function buildPreviewWorkspace(
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[],
  editorState: EditorState,
  t: ReturnType<typeof useTranslation>['t']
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
      userComponents
    }
  }

  return {
    activeEntity,
    documents,
    userComponents: upsertEntity(userComponents, activeEntity)
  }
}

function buildEditorPreviewEntity(editorState: EditorState, t: ReturnType<typeof useTranslation>['t']): LiteWikiEntity {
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
      updatedAt: now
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
    updatedAt: now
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
    '}'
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

function sortEntitiesByTitle<T extends LiteWikiEntity>(entities: T[]): T[] {
  return [...entities].sort((left, right) => left.title.localeCompare(right.title))
}

function matchesEntity(entity: LiteWikiEntity, query: string): boolean {
  const normalizedQuery = query.trim().toLocaleLowerCase()
  if (normalizedQuery === '') return true

  return entity.title.toLocaleLowerCase().includes(normalizedQuery)
    || entity.path.toLocaleLowerCase().includes(normalizedQuery)
    || entity.source.toLocaleLowerCase().includes(normalizedQuery)
}

function isEditorDirty(editorState: EditorState, activeEntity: LiteWikiEntity | null): boolean {
  if (editorState.mode === 'new') {
    return true
  }

  if (!activeEntity) {
    return false
  }

  return editorState.title !== activeEntity.title
    || editorState.source !== activeEntity.source
    || editorState.contentType !== activeEntity.contentType
}

function canLeaveCurrentEditor(isDirty: boolean, t: ReturnType<typeof useTranslation>['t']): boolean {
  return !isDirty || window.confirm(t('confirmDiscardDraft'))
}

function prependUniquePath(paths: LiteWikiEntityPath[], path: LiteWikiEntityPath): LiteWikiEntityPath[] {
  return [path, ...paths.filter((currentPath) => currentPath !== path)]
}

function findEntityByPath(
  path: LiteWikiEntityPath | null,
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[]
): LiteWikiEntity | null {
  if (!path) return null
  return documents.find((document) => document.path === path)
    ?? userComponents.find((component) => component.path === path)
    ?? null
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
