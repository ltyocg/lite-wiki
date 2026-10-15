import type { LiteWikiEntity, LiteWikiEntityPath } from '@lite-wiki/document-organization/types.ts'
import type { WorkspaceState } from './workspace-state.ts'

export function getActiveDraft(state: WorkspaceState) {
  return state.session.drafts.active
}

export function getActiveEntity(state: WorkspaceState): LiteWikiEntity | null {
  return findEntityByPath(state, state.session.activeEntityPath)
}

export function getEntityMap(state: WorkspaceState): Map<LiteWikiEntityPath, LiteWikiEntity> {
  const entityMap = new Map<LiteWikiEntityPath, LiteWikiEntity>()
  for (const document of state.domain.documents) entityMap.set(document.canonicalPath, document)
  for (const component of state.domain.userComponents) entityMap.set(component.path, component)
  for (const style of state.domain.userStyles) entityMap.set(style.path, style)
  return entityMap
}

export function getEntityPath(entity: LiteWikiEntity): LiteWikiEntityPath {
  return entity.kind === 'document' ? entity.canonicalPath : entity.path
}

export function findEntityByPath(state: WorkspaceState, path: LiteWikiEntityPath | null): LiteWikiEntity | null {
  if (!path) return null
  return (
    state.domain.documents.find((document) => document.canonicalPath === path) ??
    state.domain.userComponents.find((component) => component.path === path) ??
    state.domain.userStyles.find((style) => style.path === path) ??
    null
  )
}
