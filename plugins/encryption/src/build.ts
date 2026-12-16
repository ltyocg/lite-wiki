import { definePluginBuild } from '@lite-wiki/plugin-cli'
import { sealWikiContent } from './seal.ts'

export default definePluginBuild({
  async transformStoreItems({ items, password }) {
    if (!password) {
      throw new Error('启用 @lite-wiki/encryption 的构建需要口令：请通过环境变量 LITE_WIKI_PASSWORD 提供。')
    }
    return sealWikiContent(items, password)
  }
})
