import type { PreviewProvider } from '@lite-wiki/preview/provider'
import type { LiteWikiUserComponentContentType } from '@lite-wiki/wiki-domain/helpers'
import {
  countCharacters,
  getComponentContentTypeExtension,
  getContentTypeLabel,
  getEditorPlaceholder
} from '@lite-wiki/wiki-domain/helpers'
import clsx from 'clsx'
import {
  CheckCircle2,
  ChevronRight,
  Component,
  Download,
  FileCode2,
  FileText,
  Folder,
  HardDrive,
  type LucideIcon,
  Trash2,
  Type,
  X
} from 'lucide-react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { getDraftComponentPath, getEditorDisplayTitle, type PreviewWorkspaceData } from '../layout-helpers.ts'
import sharedClasses from '../utilities.module.css'
import type { EditorState } from '../workspace-state.ts'
import Button from './Button.tsx'
import { CodeEditor } from './CodeEditor.tsx'
import { DocumentRenderer } from './DocumentRenderer.tsx'
import classes from './LayoutWorkspace.module.css'
import WorkspaceTabs, { type WorkspaceTabsModel } from './WorkspaceTabs.tsx'

export type ComponentFileTypeOption = {
  label: string
  value: LiteWikiUserComponentContentType
}

export type DocumentParentOption = {
  id: string | null
  label: string
}

export type PageMetaItem = {
  icon: LucideIcon
  key: string
  label: string
}

export type WorkspaceEditorCommands = {
  cancelEditing(): void
  changeComponentFileType(value: LiteWikiUserComponentContentType): void
  changeDocumentParent(parentId: string | null): void
  changePreviewSource(value: string): void
  changeSource(value: string): void
  changeTitle(value: string): void
  deleteEntity(): void
  openEntity(path: string): void
  saveEntry(): void
  startEditing(): void
}

export type WorkspaceEditorModel = {
  isEditing: boolean
  isSystemEntity: boolean
  parentOptions: DocumentParentOption[]
  state: EditorState
}

export type WorkspacePreviewModel = {
  onSetComponentPreviewRequirement(value: boolean | null): void
  provider: PreviewProvider
  requirement: boolean | null
  workspace: PreviewWorkspaceData
}

export type WorkspaceToolbarAction = {
  id: string
  title: string
  isSave: boolean
  execute(): void
}

export type WorkspaceToolbarModel = {
  actions: readonly WorkspaceToolbarAction[]
  hasPageChanges: boolean
}

type LayoutWorkspaceProps = {
  commands: WorkspaceEditorCommands
  editor: WorkspaceEditorModel
  preview: WorkspacePreviewModel
  tabs: WorkspaceTabsModel
  toolbar: WorkspaceToolbarModel
}

export default function LayoutWorkspace({ commands, editor, preview, tabs, toolbar }: LayoutWorkspaceProps) {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  const titleInputId = useId()
  const editorState = editor.state
  const isEditing = editor.isEditing
  const currentTitle = getEditorDisplayTitle(editorState, t)
  const CurrentEntityIcon =
    editorState.kind === 'component' ? Component : editorState.kind === 'style' ? FileCode2 : FileText
  const currentEntityKindLabel =
    editorState.kind === 'component'
      ? t('entityKindComponent')
      : editorState.kind === 'style'
        ? t('entityKindStyle')
        : t('entityKindDocument')
  const componentExtension =
    editorState.kind === 'component'
      ? getComponentContentTypeExtension(editorState.contentType as LiteWikiUserComponentContentType)
      : null
  const editorPlaceholder = getEditorPlaceholder(t, editorState.contentType)
  const previewPlaceholder =
    editorState.contentType === 'text/jsx' ? t('componentPreviewPlaceholderJsx') : t('componentPreviewPlaceholderTsx')
  const componentFileTypeOptions: ComponentFileTypeOption[] = [
    { label: getContentTypeLabel(t, 'text/tsx'), value: 'text/tsx' },
    { label: getContentTypeLabel(t, 'text/jsx'), value: 'text/jsx' }
  ]
  const workspaceStatusLabel = toolbar.hasPageChanges ? t('workspaceDirty') : t('workspaceReady')
  const pageMetaItems: PageMetaItem[] = [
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
      label: (editorState.kind === 'component' ? getDraftComponentPath(editorState, t) : null) ?? editorState.path
    },
    {
      key: 'source',
      icon: HardDrive,
      label: editor.isSystemEntity ? t('systemEntity') : t('localEntity')
    },
    {
      key: 'character-count',
      icon: Type,
      label: t('characterCount', { count: countCharacters(editorState.source) })
    }
  ]

  return (
    <section className={classes.workspace}>
      <header className={classes.topbar}>
        <div className={classes.topbarMain}>
          <div className={classes.breadcrumbs}>
            <span className={classes.breadcrumb}>{t('appTitle')}</span>
            <ChevronRight className={classes.breadcrumbSeparator} aria-hidden="true" />
            <span className={classes.breadcrumb}>
              <CurrentEntityIcon className={sharedClasses.inlineIcon} aria-hidden="true"/>
              <span>{currentEntityKindLabel}</span>
            </span>
            <ChevronRight className={classes.breadcrumbSeparator} aria-hidden="true" />
            <span className={clsx(classes.breadcrumb, classes.breadcrumbCurrent)}>
              <CurrentEntityIcon className={sharedClasses.inlineIcon} aria-hidden="true"/>
              <span>{currentTitle}</span>
            </span>
          </div>

          <WorkspaceTabs {...tabs} onOpen={commands.openEntity}/>
        </div>

        <div className={classes.topbarActions}>
          {toolbar.actions.map((action) => (
            <Button
              key={action.id}
              aria-label={action.isSave ? action.title + ' (' + workspaceStatusLabel + ')' : action.title}
              variant="primary"
              onClick={action.execute}
              title={action.title}
            >
              {action.isSave ? <Download aria-hidden="true" /> : null}
              {action.isSave ? (
                <span
                  className={clsx(
                    classes.pageSaveIndicator,
                    toolbar.hasPageChanges ? classes.isDirty : classes.isClean
                  )}
                  aria-hidden="true"
                />
              ) : null}
              <span>{action.title}</span>
              {action.isSave ? <span className={sharedClasses.visuallyHidden}>{workspaceStatusLabel}</span> : null}
            </Button>
          ))}
        </div>
      </header>

      <div className={classes.workspaceBody}>
        <div className={clsx(classes.pageColumn, isEditing && classes.isEditing)}>
          <div className={classes.pageHero}>
            <div className={classes.pageHeroCopy}>
              {isEditing ? (
                <div className={classes.titleField}>
                  <label className={sharedClasses.visuallyHidden} htmlFor={titleInputId}>
                    {editorState.kind === 'component' ? t('componentNameLabel') : t('titleLabel')}
                  </label>
                  <div className={classes.titleFieldRow}>
                    <div
                      className={clsx(
                        classes.pageTitleInlineGroup,
                        editorState.kind === 'component' && classes.withSuffix
                      )}
                    >
                      <input
                        className={clsx(classes.pageTitleInput, editorState.kind === 'component' && classes.withSuffix)}
                        id={titleInputId}
                        onChange={(event) => commands.changeTitle(event.target.value)}
                        value={editorState.title}
                      />
                      {editorState.kind === 'component' ? (
                        <span className={classes.pageTitleSuffix}>{componentExtension}</span>
                      ) : null}
                    </div>
                    <div className={clsx(classes.pageHeroActions, classes.isEditing)}>
                      <Button onClick={commands.cancelEditing}>
                        <X aria-hidden="true" />
                        <span>{t('cancel')}</span>
                      </Button>
                      <Button variant="ghostDanger" onClick={commands.deleteEntity}>
                        <Trash2 aria-hidden="true" />
                        <span>{t('delete')}</span>
                      </Button>
                      <Button variant="primary" onClick={commands.saveEntry}>
                        <CheckCircle2 aria-hidden="true" />
                        <span>{t('saveEntry')}</span>
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className={classes.titleField}>
                  <div className={classes.titleFieldRow}>
                    <h2 className={classes.pageTitleDisplay}>{currentTitle}</h2>
                    <div className={classes.pageHeroActions}>
                      <Button onClick={commands.startEditing}>
                        <FileCode2 aria-hidden="true" />
                        <span>{t('edit')}</span>
                      </Button>
                      <Button variant="ghostDanger" onClick={commands.deleteEntity}>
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
            {editorState.kind === 'document' && isEditing ? (
              <label className={classes.documentParentControl}>
                <span className={sharedClasses.visuallyHidden}>{t('documentParentLabel')}</span>
                <select
                  aria-label={t('documentParentLabel')}
                  className={classes.documentParentSelect}
                  value={typeof editorState.parent === 'string' ? editorState.parent : ''}
                  onChange={(event) => commands.changeDocumentParent(event.target.value || null)}
                >
                  {editor.parentOptions.map((option) => (
                    <option key={option.id ?? 'root'} value={option.id ?? ''}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {pageMetaItems.map(({ icon: Icon, key, label }) =>
              key === 'content-type' && editorState.kind === 'component' && isEditing ? (
                <label key={key} className={clsx(classes.metaPill, classes.withSelect)}>
                  <Icon className={sharedClasses.inlineIcon} aria-hidden="true"/>
                  <span className={sharedClasses.visuallyHidden}>{t('componentFileTypeLabel')}</span>
                  <select
                    aria-label={t('componentFileTypeLabel')}
                    className={classes.metaPillSelectField}
                    onChange={(event) =>
                      commands.changeComponentFileType(event.target.value as ComponentFileTypeOption['value'])
                    }
                    value={editorState.contentType}
                  >
                    {componentFileTypeOptions.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <span key={key} className={classes.metaPill}>
                  <Icon className={sharedClasses.inlineIcon} aria-hidden="true"/>
                  <span>{label}</span>
                </span>
              )
            )}
          </div>

          <div className={clsx(classes.pageSplit, isEditing && classes.isEditing)}>
            {isEditing ? (
              <div className={classes.editorShell}>
                <div className={classes.editorSection}>
                  <div className={classes.editorSectionHeader}>
                    <h3 className={classes.editorSectionTitle}>{t('entryEditorLabel')}</h3>
                  </div>
                  <div className={classes.editorFrame}>
                    <CodeEditor
                      ariaLabel={t('entryEditorAriaLabel')}
                      minHeight="20rem"
                      placeholder={editorPlaceholder}
                      value={editorState.source}
                      onChange={commands.changeSource}
                    />
                  </div>
                </div>
              </div>
            ) : null}

            <section className={clsx(classes.previewPanel, isEditing && classes.isEditing)}>
              {editorState.kind === 'component' && preview.requirement !== false ? (
                <div className={classes.editorSection}>
                  <div className={classes.editorSectionHeader}>
                    <h3 className={classes.editorSectionTitle}>{t('componentPreviewEditorLabel')}</h3>
                    <p className={classes.editorSectionHint}>{t('componentPreviewEditorHint')}</p>
                  </div>
                  <div className={classes.editorFrame}>
                    <CodeEditor
                      ariaLabel={t('componentPreviewEditorAriaLabel')}
                      minHeight="220px"
                      placeholder={previewPlaceholder}
                      readOnly={!isEditing}
                      value={editorState.previewSource}
                      onChange={commands.changePreviewSource}
                    />
                  </div>
                </div>
              ) : null}
              <div className={classes.previewSurface} data-lite-wiki-preview-surface="">
                <DocumentRenderer
                  documents={preview.workspace.documents}
                  entity={preview.workspace.activeEntity}
                  onComponentPreviewRequirementChange={preview.onSetComponentPreviewRequirement}
                  openDocument={commands.openEntity}
                  previewProvider={preview.provider}
                  userComponents={preview.workspace.userComponents}
                  userStyles={preview.workspace.userStyles}
                />
              </div>
            </section>
          </div>
        </div>
      </div>
    </section>
  )
}
