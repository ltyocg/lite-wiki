import type { LiteWikiDocument, LiteWikiEntity } from '@lite-wiki/document-organization/helpers'
import type { PreviewProvider } from '@lite-wiki/preview/provider'
import type {
  LiteWikiUserComponentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '@lite-wiki/wiki-domain/helpers'
import * as editable from '@zag-js/editable'
import * as select from '@zag-js/select'
import clsx from 'clsx'
import type { TFunction } from 'i18next'
import { CheckCircle2, ChevronRight, Download, FileCode2, type LucideIcon, Trash2, X } from 'lucide-react'
import { CodeEditor } from '../code-editor.tsx'
import classes from '../layout.module.css'
import type { EditorState } from '../workspace-state.ts'
import Button from './Button.tsx'
import { DocumentRenderer } from './DocumentRenderer.tsx'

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

export type WorkspaceTab = {
  active: boolean
  label: string
  path: string
}

type LayoutWorkspaceProps = {
  componentExtension: string | null
  componentFileTypeOptions: ComponentFileTypeOption[]
  componentFileTypeSelectApi: ReturnType<typeof select.connect>
  componentPreviewRequirement: boolean | null
  currentComponentFileTypeOption?: ComponentFileTypeOption
  currentEntityKindLabel: string
  currentTitle: string
  CurrentEntityIcon: PageMetaItem['icon']
  documentParentOptions: DocumentParentOption[]
  editorPlaceholder: string
  editorState: EditorState
  hasPageChanges: boolean
  isEditing: boolean
  onCancelEditing: () => void
  onDocumentParentChange: (parentId: string | null) => void
  onDeleteEntity: () => void
  onOpenEntity: (path: string) => void
  onOpenTab: (path: string) => void
  onPreviewSourceChange: (value: string) => void
  onSaveEntry: () => void
  toolbarActions: readonly { id: string; title: string; isSave: boolean; execute(): void }[]
  onSetComponentPreviewRequirement: (value: boolean | null) => void
  onSourceChange: (value: string) => void
  onStartEditing: () => void
  openTabs: WorkspaceTab[]
  pageMetaItems: PageMetaItem[]
  previewPlaceholder: string
  previewProvider: PreviewProvider
  previewWorkspace: {
    activeEntity: LiteWikiEntity
    documents: LiteWikiDocument[]
    userComponents: LiteWikiUserComponentEntity[]
    userStyles: LiteWikiUserStyleEntity[]
  }
  t: TFunction
  titleEditable: ReturnType<typeof editable.connect>
  workspaceStatusLabel: string
}

export default function LayoutWorkspace({
  componentExtension,
  componentFileTypeOptions,
  componentFileTypeSelectApi,
  componentPreviewRequirement,
  currentComponentFileTypeOption,
  currentEntityKindLabel,
  currentTitle,
  CurrentEntityIcon,
  documentParentOptions,
  editorPlaceholder,
  editorState,
  hasPageChanges,
  isEditing,
  onCancelEditing,
  onDocumentParentChange,
  onDeleteEntity,
  onOpenEntity,
  onOpenTab,
  onPreviewSourceChange,
  onSaveEntry,
                                          toolbarActions,
  onSetComponentPreviewRequirement,
  onSourceChange,
  onStartEditing,
  openTabs,
  pageMetaItems,
  previewPlaceholder,
  previewProvider,
  previewWorkspace,
  t,
  titleEditable,
  workspaceStatusLabel
}: LayoutWorkspaceProps) {
  return (
    <section className={classes.workspace}>
      <header className={classes.topbar}>
        <div className={classes.topbarMain}>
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

          {openTabs.length > 1 ? (
            <nav aria-label={t('openTabsLabel')} className={classes.workspaceTabs}>
              {openTabs.map((tab) => (
                <button
                  aria-current={tab.active ? 'page' : undefined}
                  className={clsx(classes.workspaceTab, tab.active && classes.workspaceTabActive)}
                  key={tab.path}
                  onClick={() => onOpenTab(tab.path)}
                  title={tab.label}
                  type="button"
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          ) : null}
        </div>

        <div className={classes.topbarActions}>
          {toolbarActions.map((action) => (
            <Button
              key={action.id}
              aria-label={action.isSave ? action.title + ' (' + workspaceStatusLabel + ')' : action.title}
              className={clsx(
                classes.primaryButton,
                action.isSave && classes.pageSaveButton,
                action.isSave && hasPageChanges && classes.pageSaveButtonDirty,
              )}
              onClick={action.execute}
              title={action.title}
            >
              {action.isSave ? <Download aria-hidden="true"/> : null}
              {action.isSave ? (
                <span
                  className={clsx(
                    classes.pageSaveIndicator,
                    hasPageChanges ? classes.pageSaveIndicatorDirty : classes.pageSaveIndicatorClean,
                  )}
                  aria-hidden="true"
                />
              ) : null}
              <span>{action.title}</span>
              {action.isSave ? <span className={classes.visuallyHidden}>{workspaceStatusLabel}</span> : null}
            </Button>
          ))}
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
                    <div
                      className={clsx(
                        classes.pageTitleInlineGroup,
                        editorState.kind === 'component' && classes.pageTitleInlineGroupWithSuffix
                      )}
                    >
                      <input
                        {...titleEditable.getInputProps()}
                        className={clsx(
                          classes.pageTitleInput,
                          editorState.kind === 'component' && classes.pageTitleInputWithSuffix
                        )}
                      />
                      {editorState.kind === 'component' ? (
                        <span className={clsx(classes.pageTitleSuffix, classes.pageTitleSuffixWithField)}>
                          {componentExtension}
                        </span>
                      ) : null}
                    </div>
                    <div className={clsx(classes.pageHeroActions, classes.pageHeroActionsEditing)}>
                      <Button className={classes.ghostButton} onClick={onCancelEditing}>
                        <X aria-hidden="true" />
                        <span>{t('cancel')}</span>
                      </Button>
                      <Button className={clsx(classes.ghostButton, classes.ghostButtonDanger)} onClick={onDeleteEntity}>
                        <Trash2 aria-hidden="true" />
                        <span>{t('delete')}</span>
                      </Button>
                      <Button className={classes.primaryButton} onClick={onSaveEntry}>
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
                      <Button className={classes.ghostButton} onClick={onStartEditing}>
                        <FileCode2 aria-hidden="true" />
                        <span>{t('edit')}</span>
                      </Button>
                      <Button className={clsx(classes.ghostButton, classes.ghostButtonDanger)} onClick={onDeleteEntity}>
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
                <span className={classes.visuallyHidden}>{t('documentParentLabel')}</span>
                <select
                  aria-label={t('documentParentLabel')}
                  className={classes.documentParentSelect}
                  value={typeof editorState.parent === 'string' ? editorState.parent : ''}
                  onChange={(event) => onDocumentParentChange(event.target.value || null)}
                >
                  {documentParentOptions.map((option) => (
                    <option key={option.id ?? 'root'} value={option.id ?? ''}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {pageMetaItems.map(({ icon: Icon, key, label }) =>
              key === 'content-type' && editorState.kind === 'component' && isEditing ? (
                <div
                  key={key}
                  {...componentFileTypeSelectApi.getRootProps()}
                  className={clsx(classes.metaPill, classes.metaPillSelectRoot)}
                >
                  <label {...componentFileTypeSelectApi.getLabelProps()} className={classes.visuallyHidden}>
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
                          componentFileTypeSelectApi.open && classes.metaPillSelectIndicatorOpen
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
                    <div {...componentFileTypeSelectApi.getContentProps()} className={classes.metaPillSelectContent}>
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
                                itemState.selected && classes.metaPillSelectItemSelected
                              )}
                            >
                              <span {...componentFileTypeSelectApi.getItemTextProps({ item })}>{item.label}</span>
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
              )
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
                      minHeight="20rem"
                      placeholder={editorPlaceholder}
                      value={editorState.source}
                      onChange={onSourceChange}
                    />
                  </div>
                </div>
              </div>
            ) : null}

            <section className={clsx(classes.previewPanel, !isEditing && classes.previewPanelPreviewOnly)}>
              {editorState.kind === 'component' && componentPreviewRequirement !== false ? (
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
                      onChange={onPreviewSourceChange}
                    />
                  </div>
                </div>
              ) : null}
              <div className={classes.previewSurface} data-lite-wiki-preview-surface="">
                <DocumentRenderer
                  documents={previewWorkspace.documents}
                  entity={previewWorkspace.activeEntity}
                  onComponentPreviewRequirementChange={onSetComponentPreviewRequirement}
                  openDocument={onOpenEntity}
                  previewProvider={previewProvider}
                  userComponents={previewWorkspace.userComponents}
                  userStyles={previewWorkspace.userStyles}
                />
              </div>
            </section>
          </div>
        </div>
      </div>
    </section>
  )
}
