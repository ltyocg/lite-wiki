import type { ResourceId } from '@lite-wiki/core'
import type { LiteWikiDocument, LiteWikiEntity } from '@lite-wiki/document-organization/document-model.ts'
import type {
  LiteWikiEntityContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '@lite-wiki/wiki-domain/types.ts'

export type WorkspaceSidebarMode = 'documents' | 'components'

export type EditorState = {
  contentType: LiteWikiEntityContentType
  id: string
  kind: LiteWikiEntity['kind']
  mode: 'new' | 'edit'
  originalPath: string | null
  parent: ResourceId | null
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
  activeEntityPath: string | null
  drafts: {
    active: EditorState
  }
  navigatorState: {
    isEditing: boolean
    sidebarTreeMode: WorkspaceSidebarMode
  }
  openTabs: string[]
}

export type WorkspacePreviewState = {
  componentPreviewRequirement: boolean | null
}

export type WorkspacePersistenceState = {
  savedPageSignature: string
  varFilesVersion: number
}

export type WorkspaceState = {
  domain: WorkspaceDomainState
  persistence: WorkspacePersistenceState
  preview: WorkspacePreviewState
  session: WorkspaceSessionState
}

export function createWorkspaceState(options: {
  activeEntityPath: string | null
  documents: LiteWikiDocument[]
  editorState: EditorState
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
      userStyles: options.userStyles,
    },
    persistence: {
      savedPageSignature: options.savedPageSignature,
      varFilesVersion: 0,
    },
    preview: {
      componentPreviewRequirement: null,
    },
    session: {
      activeEntityPath: options.activeEntityPath,
      drafts: {
        active: options.editorState,
      },
      navigatorState: {
        isEditing: options.isEditing,
        sidebarTreeMode: options.sidebarTreeMode,
      },
      openTabs: options.openTabs,
    },
  }
}
