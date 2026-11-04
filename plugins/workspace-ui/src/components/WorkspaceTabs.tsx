import clsx from 'clsx'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { getEntityMap } from '../workspace-selectors.ts'
import type { WorkspaceDomainState } from '../workspace-state.ts'
import classes from './LayoutWorkspace.module.css'

export type WorkspaceTabsModel = {
  activePath: string | null
  activeTitle: string
  domain: WorkspaceDomainState
  paths: readonly string[]
}

const WorkspaceTabs = memo(function WorkspaceTabs({
                                                    activePath,
                                                    activeTitle,
                                                    domain,
                                                    onOpen,
                                                    paths
                                                  }: WorkspaceTabsModel & { onOpen(path: string): void }) {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  if (paths.length < 2) return null
  const entities = getEntityMap({ domain })
  return (
    <nav aria-label={t('openTabsLabel')} className={classes.workspaceTabs}>
      {paths.map((path) => (
        <WorkspaceTabButton
          active={path === activePath}
          key={path}
          label={path === activePath ? activeTitle : (entities.get(path)?.title ?? path)}
          onOpen={onOpen}
          path={path}
        />
      ))}
    </nav>
  )
})

const WorkspaceTabButton = memo(function WorkspaceTabButton({
                                                              active,
                                                              label,
                                                              onOpen,
                                                              path
                                                            }: {
  active: boolean
  label: string
  onOpen(path: string): void
  path: string
}) {
  return (
    <button
      aria-current={active ? 'page' : undefined}
      className={clsx(classes.workspaceTab, active && classes.isActive)}
      onClick={() => onOpen(path)}
      title={label}
      type="button"
    >
      {label}
    </button>
  )
})

export default WorkspaceTabs
