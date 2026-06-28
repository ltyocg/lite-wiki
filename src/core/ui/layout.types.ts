import type {LiteWikiUserComponentContentType} from '$:/features/wiki/types.ts'
import type {LucideIcon} from 'lucide-react'

export type SidebarTreeMode = 'documents' | 'components'

export type SidebarTreeModeOption = {
  label: string
  value: SidebarTreeMode
}

export type ComponentFileTypeOption = {
  label: string
  value: LiteWikiUserComponentContentType
}

export type SidebarTreeNode = {
  children?: SidebarTreeNode[]
  icon: 'component' | 'document' | 'folder' | 'style'
  label: string
  value: string
}

export type PageMetaItem = {
  icon: LucideIcon
  key: string
  label: string
}
