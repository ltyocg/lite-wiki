import { definePluginGate, type Resource, serverConnectionMetaName, type StoreItem } from '@lite-wiki/core'
import { assertVaultCanOpen, VaultError } from './crypto.ts'
import { createLockScreen, type LockScreen, type Translate } from './lock-screen.ts'
import { encryptionPluginId, openWikiVault, vaultResourceId } from './seal.ts'

/** 解锁结果：还原出的内容和导出时重新封存所用的口令。 */
export type UnlockResult = {
  content: readonly StoreItem[]
  password: string
}

/** 启动门禁：在 Core 选择主界面和激活插件之前解锁；没有门封的构建返回 undefined。 */
export default definePluginGate(async ({ application, signal }): Promise<UnlockResult | undefined> => {
  const { document: targetDocument, resourceStore: store } = application
  const vault = store.getResource(vaultResourceId)
  // 没有门封的构建不拦截：内容由应用以明文交付。
  if (!vault) return undefined
  const t: Translate = (key) => application.localization.t(key, { ns: encryptionPluginId })
  // 自托管服务没有口令，在线内容也不经本插件加解密；拒绝解锁，避免明文被写入服务端。
  if (targetDocument.querySelector(`head > meta[name="${serverConnectionMetaName}"]`)) {
    showRefusal(targetDocument, t('serverRefused'))
    throw new Error(t('serverRefused'))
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

/** 应用启动失败后页面没有其他界面，用固定定位的提示说明原因。 */
const showRefusal = (targetDocument: Document, message: string): void => {
  const notice = targetDocument.createElement('p')
  notice.setAttribute('role', 'alert')
  notice.textContent = message
  notice.attributeStyleMap.set('position', 'fixed')
  notice.attributeStyleMap.set('inset', '0')
  notice.attributeStyleMap.set('z-index', '2147483647')
  notice.attributeStyleMap.set('display', 'grid')
  notice.attributeStyleMap.set('place-items', 'center')
  notice.attributeStyleMap.set('padding', '2rem')
  notice.attributeStyleMap.set('background', 'light-dark(#f8fafc, #111827)')
  notice.attributeStyleMap.set('color', 'light-dark(#0f172a, #e2e8f0)')
  notice.attributeStyleMap.set('font', '1rem/1.5 system-ui, sans-serif')
  notice.attributeStyleMap.set('text-align', 'center')
  targetDocument.body.append(notice)
}
