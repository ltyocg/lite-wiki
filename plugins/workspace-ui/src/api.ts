import type { ApplicationHost, ResourceStore } from '@lite-wiki/core'
import type { PreviewProvider } from '@lite-wiki/preview/api'
import type { ReactRefreshService } from '@lite-wiki/react-refresh-transform/api'
import type { WorkspaceUiActions } from './workspace-commands.ts'

export { createWorkspaceUiActions, type WorkspaceUiActions } from './workspace-commands.ts'

/** Workspace UI 自己的交互 API，Core 不定义或注册这些操作。 */
export interface WorkspaceNavigationHandlers {
  openDocument(path: string): boolean

  save(): void
}

export interface WorkspaceNavigation {
  bind(handlers: WorkspaceNavigationHandlers): () => void

  openDocument(path: string): boolean

  save(): void

  dispose(): void
}

export function createWorkspaceNavigation(): WorkspaceNavigation {
  let handlers: WorkspaceNavigationHandlers | undefined
  return {
    bind(next) {
      handlers = next
      return () => {
        if (handlers === next) handlers = undefined
      }
    },
    openDocument(path) {
      if (!handlers) throw new Error('Workspace Shell is not mounted.')
      return handlers.openDocument(path)
    },
    save() {
      if (!handlers) throw new Error('Workspace Shell is not mounted.')
      handlers.save()
    },
    dispose() {
      handlers = undefined
    },
  }
}

export interface WorkspaceShellDependencies {
  resources: ResourceStore
  application: ApplicationHost
  preview: PreviewProvider
  refresh: ReactRefreshService
  actions: WorkspaceUiActions
  navigation: WorkspaceNavigation
}
