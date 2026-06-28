import classes from '$:/core/ui/layout.module.css'
import type {SidebarTreeNode} from '$:/core/ui/layout.types.ts'
import * as tree from '@zag-js/tree-view'
import clsx from 'clsx'
import {ChevronRight, Component, FileCode2, FileText, Folder, FolderOpen} from 'lucide-react'
import type {CSSProperties} from 'react'

export default function SidebarTreeNodeView({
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
          {nodeState.expanded ? (
            <FolderOpen className={classes.documentTreeNodeIcon} aria-hidden="true" />
          ) : (
            <Folder className={classes.documentTreeNodeIcon} aria-hidden="true" />
          )}
          <span {...api.getBranchTextProps(nodeProps)} className={classes.documentTreeLabel}>
            {node.label}
          </span>
        </div>
        <div {...api.getBranchContentProps(nodeProps)} className={classes.documentTreeBranchContent}>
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
