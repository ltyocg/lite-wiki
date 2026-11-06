import type {
  LiteWikiDocument,
  LiteWikiEntity,
  LiteWikiEntityContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity
} from '@lite-wiki/wiki-domain/helpers'

export type WorkspaceSidebarMode = 'documents' | 'components'

export type EditorState = {
  contentType: LiteWikiEntityContentType
  id: string
  kind: LiteWikiEntity['kind']
  mode: 'new' | 'edit'
  originalPath: string | null
  parent: string | null
  path: string
  previewSource: string
  source: string
  title: string
}

export type WorkspaceDomainState = {
  /** 当前持久化实体集合；实体自身的 updatedAt 表示最后一次实体变更。 */
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}

export type WorkspaceSessionState = {
  activeDraft: EditorState
  activeEntityPath: string | null
  isEditing: boolean
  openTabs: string[]
  sidebarTreeMode: WorkspaceSidebarMode
}

export type WorkspacePreviewState = {
  componentPreviewRequirement: boolean | null
}

export type WorkspacePersistenceState = {
  savedPageSignature: string
}

export type WorkspaceState = {
  domain: WorkspaceDomainState
  persistence: WorkspacePersistenceState
  preview: WorkspacePreviewState
  session: WorkspaceSessionState
}

export function createWorkspaceState(options: {
  activeDraft: EditorState
  activeEntityPath: string | null
  documents: LiteWikiDocument[]
  isEditing: boolean
  openTabs: string[]
  savedPageSignature: string
  sidebarTreeMode: WorkspaceSidebarMode
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}): WorkspaceState {
  return {
    domain: {
      documents: options.documents,
      userComponents: options.userComponents,
      userStyles: options.userStyles
    },
    persistence: {
      savedPageSignature: options.savedPageSignature
    },
    preview: {
      componentPreviewRequirement: null
    },
    session: {
      activeDraft: options.activeDraft,
      activeEntityPath: options.activeEntityPath,
      isEditing: options.isEditing,
      openTabs: options.openTabs,
      sidebarTreeMode: options.sidebarTreeMode
    }
  }
}
