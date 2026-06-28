import LiteWikiLogo from '$:/core/ui/components/LiteWikiLogo.tsx'
import SidebarTreeNodeView from '$:/core/ui/components/SidebarTreeNodeView.tsx'
import classes from '$:/core/ui/layout.module.css'
import type {SidebarTreeMode, SidebarTreeModeOption, SidebarTreeNode} from '$:/core/ui/layout.types.ts'
import * as select from '@zag-js/select'
import * as tree from '@zag-js/tree-view'
import clsx from 'clsx'
import type {TFunction} from 'i18next'
import {CheckCircle2, ChevronRight, Component, FilePlus2, FileText, FolderOpen} from 'lucide-react'
import Button from './Button.tsx'

type LayoutSidebarProps = {
  currentSidebarTreeModeOption?: SidebarTreeModeOption
  onCreateComponent: () => void
  onCreateDocument: () => void
  sidebarTreeApi: tree.Api
  sidebarTreeCountLabel: string
  sidebarTreeMode: SidebarTreeMode
  sidebarTreeModeOptions: SidebarTreeModeOption[]
  sidebarTreeNodes: SidebarTreeNode[]
  sidebarTreeSelectApi: ReturnType<typeof select.connect>
  t: TFunction
}

export default function LayoutSidebar({
  currentSidebarTreeModeOption,
  onCreateComponent,
  onCreateDocument,
  sidebarTreeApi,
  sidebarTreeCountLabel,
  sidebarTreeMode,
  sidebarTreeModeOptions,
  sidebarTreeNodes,
  sidebarTreeSelectApi,
  t,
}: LayoutSidebarProps) {
  const SidebarTreeIcon = sidebarTreeMode === 'documents' ? FolderOpen : Component
  const SidebarTreeMetaIcon = sidebarTreeMode === 'documents' ? FileText : Component

  return (
    <aside className={classes.sidebar}>
      <div className={classes.sidebarHeader}>
        <div className={classes.sidebarBrand}>
          <LiteWikiLogo className={classes.sidebarBrandMark} />
          <div className={classes.sidebarBrandCopy}>
            <h1 className={classes.sidebarTitle}>{t('appTitle')}</h1>
          </div>
        </div>
        <Button onClick={sidebarTreeMode === 'documents' ? onCreateDocument : onCreateComponent}>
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
  )
}
