import { definePluginLifecycle, type Resource, serverConnectionMetaName, type StoreItem } from '@lite-wiki/core'
import { assertVaultCanOpen, VaultError } from './crypto.ts'
import { createLockScreen, type LockScreen, type Translate } from './lock-screen.ts'
import { encryptionPluginId, openWikiVault, restoreWikiContent, sealWikiContent, vaultResourceId } from './seal.ts'

/** 解锁结果：还原出的内容和导出时重新封存所用的口令。 */
type UnlockResult = {
  content: readonly StoreItem[]
  password: string
}

export default definePluginLifecycle({
  /** 在选择主界面和激活插件之前解锁；没有门封时返回 undefined。 */
  async prepare({ application, signal }): Promise<UnlockResult | undefined> {
    const { document: targetDocument, resourceStore: store } = application
    const vault = store.getResource(vaultResourceId)
    if (!vault) return undefined
    const t: Translate = application.localization.forNamespace(encryptionPluginId)
    // 自托管服务没有口令，在线内容也不经本插件加解密；拒绝解锁，避免明文被写入服务端。
    if (targetDocument.querySelector(`head > meta[name="${serverConnectionMetaName}"]`)) {
      const message = t('serverRefused')
      showRefusal(targetDocument, message, signal)
      throw new Error(message)
    }
    // 向用户索要口令之前先确认门封可读、页面可以解密。
    try {
      assertVaultCanOpen(vault.content.data)
    } catch (error) {
      throw new Error(t(vaultFailureKey(error)))
    }
    const lock = createLockScreen(targetDocument, t, signal)
    try {
      return await readUnlockPassword(lock, vault)
    } finally {
      lock.close()
    }
  },
  activate({ application, prepareResult, registerSavedHtmlTransform }) {
    // 没有加密内容就没有准备结果，也不改写导出。
    if (prepareResult === undefined) return
    const { content, password } = prepareResult as UnlockResult
    restoreWikiContent(application.resourceStore, content)
    // 导出时用同一口令重新封存，下载的 HTML 不包含明文。
    registerSavedHtmlTransform((items) => sealWikiContent(items, password))
  }
})

/** 等待用户输入正确口令；口令错误时留在解锁框重试，其他错误直接终止启动。 */
const readUnlockPassword = async (lock: LockScreen, vault: Resource): Promise<UnlockResult> => {
  for (;;) {
    const password = await lock.read()
    try {
      return { content: await openWikiVault(vault, password), password }
    } catch (error) {
      if (!(error instanceof VaultError) || error.code !== 'wrongPassword') throw error
      lock.reject()
    }
  }
}

const vaultFailureKey = (error: unknown): string =>
  error instanceof VaultError && error.code === 'unsupported' ? 'unsupported' : 'invalidVault'

/** 用顶层非模态提示说明拒绝启动的原因；下一轮启动时移除。 */
const showRefusal = (targetDocument: Document, message: string, signal: AbortSignal): void => {
  const notice = targetDocument.createElement('p')
  notice.setAttribute('role', 'alert')
  notice.setAttribute('popover', 'manual')
  notice.textContent = message
  notice.attributeStyleMap.set('position', 'fixed')
  notice.attributeStyleMap.set('inset', '0')
  notice.attributeStyleMap.set('width', 'auto')
  notice.attributeStyleMap.set('height', 'auto')
  notice.attributeStyleMap.set('margin', '0')
  notice.attributeStyleMap.set('border', '0')
  notice.attributeStyleMap.set('align-content', 'center')
  notice.attributeStyleMap.set('padding', '2rem')
  notice.attributeStyleMap.set('color-scheme', 'light dark')
  notice.attributeStyleMap.set('background', 'light-dark(#f8fafc, #111827)')
  notice.attributeStyleMap.set('color', 'light-dark(#0f172a, #e2e8f0)')
  notice.attributeStyleMap.set('font', '1rem/1.5 system-ui, sans-serif')
  notice.attributeStyleMap.set('text-align', 'center')
  targetDocument.body.append(notice)
  notice.showPopover()
  signal.addEventListener('abort', () => notice.remove(), { once: true })
}
