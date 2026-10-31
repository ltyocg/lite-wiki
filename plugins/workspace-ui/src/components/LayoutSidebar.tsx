import * as tree from '@zag-js/tree-view'
import type { TFunction } from 'i18next'
import { Component, FilePlus2 } from 'lucide-react'
import type { SidebarTreeNode } from '../layout-tree.ts'
import classes from '../layout.module.css'
import type { WorkspaceSidebarMode } from '../workspace-state.ts'
import Button from './Button.tsx'
import LiteWikiLogo from './LiteWikiLogo.tsx'
import SidebarTreeNodeView from './SidebarTreeNodeView.tsx'

export type SidebarTreeModeOption = {
  label: string
  value: WorkspaceSidebarMode
}

type LayoutSidebarProps = {
  onCreateComponent: () => void
  onCreateComponentAtNode: (node: SidebarTreeNode) => void
  onCreateDocument: () => void
  onCreateDocumentAtNode: (node: SidebarTreeNode) => void
  onSidebarTreeModeChange: (value: WorkspaceSidebarMode) => void
  sidebarTreeApi: tree.Api
  sidebarTreeMode: WorkspaceSidebarMode
  sidebarTreeModeOptions: SidebarTreeModeOption[]
  sidebarTreeNodes: SidebarTreeNode[]
  t: TFunction
}

export default function LayoutSidebar({
  onCreateComponent,
  onCreateComponentAtNode,
  onCreateDocument,
  onCreateDocumentAtNode,
  onSidebarTreeModeChange,
  sidebarTreeApi,
  sidebarTreeMode,
  sidebarTreeModeOptions,
  sidebarTreeNodes,
  t
}: LayoutSidebarProps) {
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
            <select
              aria-label={t('sidebarTreeLabel')}
              className={classes.sidebarSectionTitleSelect}
              onChange={(event) => onSidebarTreeModeChange(event.target.value as WorkspaceSidebarMode)}
              value={sidebarTreeMode}
            >
              {sidebarTreeModeOptions.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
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
