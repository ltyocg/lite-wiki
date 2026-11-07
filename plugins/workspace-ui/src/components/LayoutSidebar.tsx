import type * as treeView from '@zag-js/tree-view'
import { Component, FilePlus2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SidebarTreeNode } from '../layout-tree.ts'
import type { WorkspaceSidebarMode } from '../workspace-state.ts'
import Button from './Button.tsx'
import classes from './LayoutSidebar.module.css'
import LiteWikiLogo from './LiteWikiLogo.tsx'
import SidebarTreeNodeView from './SidebarTreeNodeView.tsx'

export type SidebarTreeModeOption = {
  label: string
  value: WorkspaceSidebarMode
}

export type SidebarCommands = {
  createComponent(options?: { directory?: string }): void
  createComponentAtNode(node: SidebarTreeNode): void
  createDocument(options?: { parentId?: string | null; path?: string; title?: string }): void
  createDocumentAtNode(node: SidebarTreeNode): void
  setTreeMode(mode: WorkspaceSidebarMode): void
}

type LayoutSidebarProps = {
  commands: SidebarCommands
  tree: {
    api: treeView.Api
    mode: WorkspaceSidebarMode
    nodes: SidebarTreeNode[]
  }
}

export default function LayoutSidebar({ commands, tree }: LayoutSidebarProps) {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  const isDocumentsMode = tree.mode === 'documents'
  const treeModeOptions: SidebarTreeModeOption[] = [
    { label: t('documentsLabel'), value: 'documents' },
    { label: t('componentsLabel'), value: 'components' }
  ]
  const createLabel = isDocumentsMode ? t('newEntry') : t('newComponent')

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
        <section {...tree.api.getRootProps()} className={classes.sidebarSection}>
          <div className={classes.sidebarSectionHeader}>
            <select
              aria-label={t('sidebarTreeLabel')}
              className={classes.sidebarSectionTitleSelect}
              onChange={(event) => commands.setTreeMode(event.target.value as WorkspaceSidebarMode)}
              value={tree.mode}
            >
              {treeModeOptions.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
            <Button
              className={classes.sidebarSectionMetaAction}
              onClick={isDocumentsMode ? () => commands.createDocument() : () => commands.createComponent()}
            >
              {isDocumentsMode ? <FilePlus2 aria-hidden="true" /> : <Component aria-hidden="true" />}
              <span>{createLabel}</span>
            </Button>
          </div>
          <div {...tree.api.getTreeProps()} className={classes.documentTree}>
            {tree.nodes.map((node, index) => (
              <SidebarTreeNodeView
                key={node.value}
                api={tree.api}
                createLabel={createLabel}
                indexPath={[index]}
                node={node}
                onCreate={isDocumentsMode ? commands.createDocumentAtNode : commands.createComponentAtNode}
              />
            ))}
          </div>
        </section>
      </div>
    </aside>
  )
}
