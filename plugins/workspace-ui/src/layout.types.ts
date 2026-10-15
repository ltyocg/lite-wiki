import type { LiteWikiEntityPath, LiteWikiUserComponentContentType } from '@lite-wiki/document-organization/types.ts'
import type { LucideIcon } from 'lucide-react'

export type SidebarTreeMode = 'documents' | 'components'

export type SidebarTreeModeOption = {
  label: string
  value: SidebarTreeMode
}

export type ComponentFileTypeOption = {
  label: string
  value: LiteWikiUserComponentContentType
}

export type DocumentParentOption = {
  id: string | null
  label: string
}

export type SidebarTreeNode = {
  children?: SidebarTreeNode[]
  icon: 'component' | 'document' | 'folder' | 'style'
  label: string
  value: string
}

export type WorkspaceTab = {
  active: boolean
  label: string
  path: LiteWikiEntityPath
}

export type PageMetaItem = {
  icon: LucideIcon
  key: string
  label: string
}
