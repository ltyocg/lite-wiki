import type { StoreReader } from '@lite-wiki/core'
import { isTextMimeType } from '@lite-wiki/runtime'
import { createEntityPreviewCompiler } from './document-module-runtime.ts'

export type PreviewProvider = {
  compileEntityForPreview: ReturnType<typeof createEntityPreviewCompiler>
  /** 把资源内容解析成可用于 `img src` 等场景的 URL；资源不存在时返回 null。 */
  createResourceSrc: (id: string) => string | null
}

export function createPreviewProvider(resourceStore: StoreReader, options?: { signal?: AbortSignal }): PreviewProvider {
  return {
    compileEntityForPreview: createEntityPreviewCompiler(resourceStore, options),
    createResourceSrc(id) {
      const record = resourceStore.getResource(id)
      if (!record) return null
      // 统一产出不可变的 data URL：渲染期可以同步解析，无需创建/撤销 Blob URL，首帧即是最终地址。
      return isTextMimeType(record.content.mimeType)
        ? `data:${record.content.mimeType};charset=utf-8,${encodeURIComponent(record.content.data)}`
        : `data:${record.content.mimeType};base64,${record.content.data}`
    }
  }
}
