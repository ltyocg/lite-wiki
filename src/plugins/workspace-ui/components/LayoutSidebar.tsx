import * as select from '@zag-js/select'
import * as tree from '@zag-js/tree-view'
import clsx from 'clsx'
import type {TFunction} from 'i18next'
import {CheckCircle2, ChevronRight, Component, FilePlus2, FolderOpen} from 'lucide-react'
import LiteWikiLogo from 'lw://system/plugins/workspace-ui/components/LiteWikiLogo.tsx'
import SidebarTreeNodeView from 'lw://system/plugins/workspace-ui/components/SidebarTreeNodeView.tsx'
import classes from 'lw://system/plugins/workspace-ui/layout.module.css'
import type {SidebarTreeMode, SidebarTreeModeOption, SidebarTreeNode} from 'lw://system/plugins/workspace-ui/layout.types.ts'
import Button from './Button.tsx'

type LayoutSidebarProps = {
  currentSidebarTreeModeOption?: SidebarTreeModeOption
  onCreateComponent: () => void
  onCreateComponentAtNode: (node: SidebarTreeNode) => void
  onCreateDocument: () => void
  onCreateDocumentAtNode: (node: SidebarTreeNode) => void
  sidebarTreeApi: tree.Api
  sidebarTreeMode: SidebarTreeMode
  sidebarTreeModeOptions: SidebarTreeModeOption[]
  sidebarTreeNodes: SidebarTreeNode[]
  sidebarTreeSelectApi: ReturnType<typeof select.connect>
  t: TFunction
}

export default function LayoutSidebar({
  currentSidebarTreeModeOption,
  onCreateComponent,
  onCreateComponentAtNode,
  onCreateDocument,
  onCreateDocumentAtNode,
  sidebarTreeApi,
  sidebarTreeMode,
  sidebarTreeModeOptions,
  sidebarTreeNodes,
  sidebarTreeSelectApi,
  t,
}: LayoutSidebarProps) {
  const SidebarTreeIcon = sidebarTreeMode === 'documents' ? FolderOpen : Component

  return (
    <aside className={classes.sidebar}>
      <div className={classes.sidebarHeader}>
        <div className={classes.sidebarBrand}>
          <LiteWikiLogo className={classes.sidebarBrandMark} />
          <div className={classes.sidebarBrandCopy}>
            <h1 className={classes.sidebarTitle}>{t('appTitle')}</h1>
          </div>
        </div>
      </div>
      <div className={classes.sidebarBody}>
        <section {...sidebarTreeApi.getRootProps()} className={classes.sidebarSection}>
          <div className={classes.sidebarSectionHeader}>
            <div {...sidebarTreeSelectApi.getRootProps()} className={classes.sidebarSectionTitleSelectRoot}>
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
                    <span {...sidebarTreeSelectApi.getValueTextProps()}>{currentSidebarTreeModeOption?.label}</span>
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
                <div {...sidebarTreeSelectApi.getContentProps()} className={classes.sidebarSectionTitleSelectContent}>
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
                            itemState.highlighted && classes.sidebarSectionTitleSelectItemHighlighted,
                            itemState.selected && classes.sidebarSectionTitleSelectItemSelected,
                          )}
                        >
                          <span className={classes.sidebarSectionTitleSelectItemLabel}>
                            <ItemIcon className={classes.inlineIcon} aria-hidden="true" />
                            <span {...sidebarTreeSelectApi.getItemTextProps({ item })}>{item.label}</span>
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
            <Button
              className={classes.sidebarSectionMetaAction}
              onClick={sidebarTreeMode === 'documents' ? onCreateDocument : onCreateComponent}
            >
              {sidebarTreeMode === 'documents' ? <FilePlus2 aria-hidden="true" /> : <Component aria-hidden="true" />}
              <span>{sidebarTreeMode === 'documents' ? t('newEntry') : t('newComponent')}</span>
            </Button>
          </div>
          <div {...sidebarTreeApi.getTreeProps()} className={classes.documentTree}>
            {sidebarTreeNodes.map((node, index) => (
              <SidebarTreeNodeView
                key={node.value}
                api={sidebarTreeApi}
                createLabel={sidebarTreeMode === 'documents' ? t('newEntry') : t('newComponent')}
                indexPath={[index]}
                node={node}
                onCreate={sidebarTreeMode === 'documents' ? onCreateDocumentAtNode : onCreateComponentAtNode}
              />
            ))}
          </div>
        </section>
      </div>
    </aside>
  )
}
