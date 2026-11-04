import type {
  LiteWikiDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity
} from '@lite-wiki/wiki-domain/helpers'
import type { TFunction } from 'i18next'
import { useMemo } from 'react'
import { buildPreviewWorkspace, type PreviewWorkspaceData } from './layout-helpers.ts'
import type { EditorState } from './workspace-state.ts'

/** 只在内容或草稿变化时重建预览输入，预览状态回写保持集合引用不变。 */
export function usePreviewWorkspace(
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[],
  userStyles: LiteWikiUserStyleEntity[],
  editorState: EditorState,
  t: TFunction
): PreviewWorkspaceData {
  return useMemo(
    () => buildPreviewWorkspace(documents, userComponents, userStyles, editorState, t),
    [documents, userComponents, userStyles, editorState, t]
  )
}
