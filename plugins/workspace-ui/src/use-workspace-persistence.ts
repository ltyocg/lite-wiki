import { useEffect } from 'react'
import type { WorkspacePatch } from './workspace-update.ts'

/** 追踪工作区保存状态：签名落后时标记已保存，未落盘时拦截页面关闭。 */
export function useWorkspacePersistence(options: {
  currentSignature: string
  hasPageChanges: boolean
  isDirty: boolean
  patchWorkspace(patch: WorkspacePatch): void
  savedSignature: string
}): void {
  const { currentSignature, hasPageChanges, isDirty, patchWorkspace, savedSignature } = options

  useEffect(() => {
    if (isDirty || currentSignature === savedSignature) return
    patchWorkspace({ persistence: { savedPageSignature: currentSignature } })
  }, [currentSignature, isDirty, patchWorkspace, savedSignature])

  // store 有改动且尚未写回 HTML 文件时，关闭页面前让浏览器弹出离开确认。
  useEffect(() => {
    if (!hasPageChanges) return
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [hasPageChanges])
}
