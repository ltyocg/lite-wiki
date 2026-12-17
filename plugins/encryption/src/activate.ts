import { definePluginActivation } from '@lite-wiki/core'
import type { UnlockResult } from './prepare.ts'
import { restoreWikiContent, sealWikiContent } from './seal.ts'

export default definePluginActivation({
  activate({ application, prepareResult, registerSavedHtmlTransform }) {
    // 没有加密内容就没有准备结果，也不改写导出。
    if (prepareResult === undefined) return
    const { content, password } = prepareResult as UnlockResult
    restoreWikiContent(application.resourceStore, content)
    // 导出时用同一口令重新封存，下载的 HTML 不包含明文。
    registerSavedHtmlTransform((items) => sealWikiContent(items, password))
  }
})
