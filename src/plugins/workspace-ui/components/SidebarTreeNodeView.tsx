import * as tree from '@zag-js/tree-view'
import clsx from 'clsx'
import {ChevronRight, Component, FileCode2, FileText, Folder, FolderOpen, Plus} from 'lucide-react'
import classes from 'lw://system/plugins/workspace-ui/layout.module.css'
import type {SidebarTreeNode} from 'lw://system/plugins/workspace-ui/layout.types.ts'
import type {CSSProperties, MouseEvent} from 'react'

export default function SidebarTreeNodeView({
  api,
  indexPath,
  node,
  onCreate,
  createLabel,
}: {
  api: tree.Api
  createLabel: string
  indexPath: number[]
  node: SidebarTreeNode
  onCreate: (node: SidebarTreeNode) => void
}) {
  const nodeProps = { indexPath, node }
  const nodeState = api.getNodeState(nodeProps)
  const depthStyle = { '--tree-depth': String(Math.max(0, nodeState.depth - 1)) } as CSSProperties
  const rowClassName = clsx(classes.documentTreeNode, nodeState.selected && classes.documentTreeNodeSelected)
  const createButtonTitle = `${createLabel} · ${node.label}`
  const handleCreateClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    onCreate(node)
  }
  const handleCreateMouseDown = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
  }
  const handleBranchContentDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()

    if (nodeState.expanded) {
      api.collapse([node.value])
      return
    }

    api.expand([node.value])
  }

  if (nodeState.isBranch) {
    return (
      <div {...api.getBranchProps(nodeProps)} className={classes.documentTreeBranch}>
        <div {...api.getBranchControlProps(nodeProps)} className={rowClassName} style={depthStyle}>
          <button {...api.getBranchTriggerProps(nodeProps)} type="button" className={classes.documentTreeTrigger}>
            <ChevronRight
              {...api.getBranchIndicatorProps(nodeProps)}
              className={clsx(
                classes.documentTreeIndicator,
                nodeState.expanded && classes.documentTreeIndicatorExpanded,
              )}
              aria-hidden="true"
            />
          </button>
          <div className={classes.documentTreeNodeContent} onDoubleClick={handleBranchContentDoubleClick}>
            {nodeState.expanded ? (
              <FolderOpen className={classes.documentTreeNodeIcon} aria-hidden="true" />
            ) : (
              <Folder className={classes.documentTreeNodeIcon} aria-hidden="true" />
            )}
            <span {...api.getBranchTextProps(nodeProps)} className={classes.documentTreeLabel}>
              {node.label}
            </span>
          </div>
          <button
            aria-label={createButtonTitle}
            className={classes.documentTreeAction}
            title={createButtonTitle}
            type="button"
            onClick={handleCreateClick}
            onMouseDown={handleCreateMouseDown}
          >
            <Plus className={classes.inlineIcon} aria-hidden="true" />
          </button>
        </div>
        <div {...api.getBranchContentProps(nodeProps)} className={classes.documentTreeBranchContent}>
          {node.children?.map((childNode, childIndex) => (
            <SidebarTreeNodeView
              key={childNode.value}
              api={api}
              createLabel={createLabel}
              indexPath={[...indexPath, childIndex]}
              node={childNode}
              onCreate={onCreate}
            />
          ))}
        </div>
      </div>
    )
  }

  return (
    <div {...api.getItemProps(nodeProps)} className={rowClassName} style={depthStyle}>
      <span className={classes.documentTreeTriggerSpacer} aria-hidden="true" />
      <div className={classes.documentTreeNodeContent}>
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
      <button
        aria-label={createButtonTitle}
        className={classes.documentTreeAction}
        title={createButtonTitle}
        type="button"
        onClick={handleCreateClick}
        onMouseDown={handleCreateMouseDown}
      >
        <Plus className={classes.inlineIcon} aria-hidden="true" />
      </button>
    </div>
  )
}
