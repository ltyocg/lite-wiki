import { definePlugin } from '@lite-wiki/core'
import type { UnlockResult } from './gate.ts'
import { restoreWikiContent, sealWikiContent } from './seal.ts'

export default definePlugin({
  activate({ application, gateResult, transformSavedHtml }) {
    // 门禁在没有加密的构建中返回 undefined，此时不拦截，也不改写导出。
    if (gateResult === undefined) return
    const { content, password } = gateResult as UnlockResult
    restoreWikiContent(application.resourceStore, content)
    // 导出时用同一口令重新封存，下载的 HTML 不包含明文。
    transformSavedHtml((items) => sealWikiContent(items, password))
  }
})
