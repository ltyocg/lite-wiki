import { isPluginResourceBundle, isResourceBundle, type ResourceBundle, ResourceStore } from '@lite-wiki/core'
import { type RuntimeApi, runtimeGlobalSymbolDescription } from '@lite-wiki/runtime'
import { documentsBundleId } from '@lite-wiki/wiki-domain/helpers'
import { JSDOM } from 'jsdom'
import { webcrypto } from 'node:crypto'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import { expect, test, vi } from 'vitest'
import { applicationStateKey } from '../packages/core/src/application/update.ts'
import { openWikiVault, vaultResourceId } from '../plugins/encryption/src/seal.ts'
import { buildLiteWiki } from './lib/build-lite-wiki.ts'
import {
  installAdoptedStyleSheetsStub,
  installAttributeStyleMapStub,
  installDialogStub,
  installPopoverStub
} from './lib/dom-stubs.ts'
import { resolveFirstPartyPlugin } from './lib/first-party-plugin-catalog.ts'

const password = 'correct horse battery staple'
const encryptionId = '@lite-wiki/encryption'
const outputFileName = 'lite-wiki.encryption-test.html'

// 覆盖实际交付的 HTML：构建产物中只有密文，解锁后才挂载主界面，导出重新封存。
test('加密构建不包含明文，解锁后才能访问，导出仍是密文', { timeout: 240_000 }, async () => {
  // 同时启用两个主界面，验证解锁框先于主界面选择出现。
  const pluginPackages = [
    '@lite-wiki/loading',
    '@lite-wiki/noscript',
    '@lite-wiki/wiki-ui',
    '@lite-wiki/minimal-ui',
    encryptionId
  ].map(resolveFirstPartyPlugin)
  await expect(buildLiteWiki({ pluginPackages, outputFileName }), '未提供口令时拒绝构建并说明如何提供').rejects.toThrow(
    /LITE_WIKI_PASSWORD/
  )
  const outputFile = await buildLiteWiki({ pluginPackages, password, outputFileName })
  try {
    const html = await fs.readFile(outputFile, 'utf8')
    const built = new JSDOM(html)
    const snapshotText = built.window.document.querySelector('script[data-lite-wiki="store"]')!.textContent!
    built.window.close()
    const documents = (
      JSON.parse(await fs.readFile(new URL('../content/documents.json', import.meta.url), 'utf8')) as {
        documents: { id: string; title: string; source: string }[]
      }
    ).documents

    const store = ResourceStore.fromSnapshot(JSON.parse(snapshotText))
    const encryption = store.getBundle(`$:/plugins/${encryptionId}`)
    expect(encryption).toMatchObject({
      manifest: {
        prepare: `$:/plugins/${encryptionId}/lifecycle.js`,
        activate: `$:/plugins/${encryptionId}/lifecycle.js`
      }
    })
    expect(store.getBundle(documentsBundleId), '文档 Bundle 不随产物交付').toBeNull()
    expect(store.listResources({ resourceType: 'asset' }), '图片不以明文交付').toEqual([])
    const vault = store.getResource(vaultResourceId)!
    expect(vault).toMatchObject({ readonly: true, fields: { resourceType: 'encrypted-vault' } })
    const sealedDocuments = (await openWikiVault(vault, password)).find(({ id }) => id === documentsBundleId) as
      | ResourceBundle
      | undefined
    expect(sealedDocuments?.entries.map(({ id }) => id)).toStrictEqual(documents.map(({ id }) => id))
    await expect(openWikiVault(vault, 'wrong password')).rejects.toMatchObject({ code: 'wrongPassword' })
    for (const { title, source } of documents) {
      expect(snapshotText.includes(title), `标题泄漏：${title}`).toBe(false)
      expect(html.includes(source.slice(0, 60)), `正文泄漏：${title}`).toBe(false)
    }

    const dom = new JSDOM(html, {
      runScripts: 'outside-only',
      pretendToBeVisual: true,
      url: 'file:///lite-wiki.html'
    })
    try {
      const { document } = dom.window
      Object.assign(dom.window, { Blob, structuredClone, TextDecoder, TextEncoder })
      // jsdom 的 crypto 没有 Web Crypto；产物中的插件通过全局 crypto.subtle 加解密。
      Object.defineProperty(dom.window, 'crypto', { configurable: true, value: webcrypto })
      installAdoptedStyleSheetsStub(document)
      installAttributeStyleMapStub(document)
      installDialogStub(document)
      installPopoverStub(document)
      const context = dom.getInternalVMContext()
      const lockScreen = () => document.querySelector('lite-wiki-encryption-lock')
      const submitPassword = (value: string) => {
        const shadow = lockScreen()!.shadowRoot!
        shadow.querySelector<HTMLInputElement>('input')!.value = value
        shadow.querySelector('form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
      }
      const bootstrap = document.querySelector('script[data-lite-wiki="bootstrap"]')!.textContent
      const starting = vm.runInContext(`(async () => {\n${bootstrap}\n})()`, context) as Promise<void>

      await vi.waitFor(() => expect(lockScreen()).not.toBeNull(), { timeout: 10_000 })
      const runtime = Reflect.get(dom.window, Symbol.for(runtimeGlobalSymbolDescription)) as RuntimeApi
      const state = () => runtime.getSharedSingletons().get(applicationStateKey)
      expect(document.querySelector('[data-wiki-ui]'), '解锁前不挂载主界面').toBeNull()
      expect(document.querySelector('lw-ui-choice'), '解锁前不显示主界面选择').toBeNull()
      expect(state()?.current, '解锁前不激活任何插件').toBeUndefined()
      expect(document.body.textContent).not.toContain(documents[0]!.title)

      submitPassword('wrong password')
      await vi.waitFor(
        () => expect(lockScreen()!.shadowRoot!.querySelector('[role="alert"]')?.textContent).toBe('密码错误，请重试。'),
        { timeout: 10_000 }
      )
      expect(document.querySelector('[data-wiki-ui]')).toBeNull()
      expect(document.querySelector('lw-ui-choice')).toBeNull()

      submitPassword(password)
      const choiceTag = 'lw-ui-choice'
      const chooser = await vi.waitFor(() => {
        expect(document.querySelector(choiceTag)?.shadowRoot?.querySelector('dialog')?.open).toBe(true)
        return document.querySelector(choiceTag)!
      })
      expect(lockScreen(), '解锁后才显示主界面选择').toBeNull()
      expect(document.querySelector('[data-wiki-ui]')).toBeNull()
      chooser.shadowRoot!.querySelector<HTMLButtonElement>('button[value="@lite-wiki/wiki-ui"]')!.click()
      await starting
      expect(document.querySelector(choiceTag)).toBeNull()
      expect(document.querySelector('[data-lite-wiki-bootstrap-error]')).toBeNull()
      expect(document.querySelector('[data-wiki-ui]'), '解锁后挂载主界面').not.toBeNull()
      expect(document.body.textContent).toContain(documents[0]!.title)

      const application = runtime
        .getSharedSingletons()
        .get(runtime.defineSharedKey('lite-wiki.application-runtime-context')) as {
        resourceStore: ResourceStore
      }
      const live = application.resourceStore
      expect(live.getBundle(documentsBundleId)!.entries.map(({ id }) => id)).toStrictEqual(
        documents.map(({ id }) => id)
      )
      const marker = '解锁后补充的一行'
      live.writeBundle(documentsBundleId, {
        bundleType: 'documents',
        entries: live
          .getBundle(documentsBundleId)!
          .entries.map((entry, index) =>
            index === 0
              ? { ...entry, content: { ...entry.content, data: `${entry.content.data}\n\n${marker}` } }
              : entry
          )
      })
      const exported = await state()!.current!.host.transformSavedHtml(live.exportItems())
      expect(JSON.stringify(exported), '导出的快照不包含明文修改').not.toContain(marker)
      const exportedVault = exported
        .flatMap((item) => (isResourceBundle(item) && isPluginResourceBundle(item) ? [item] : []))
        .find(({ manifest }) => manifest.id === encryptionId)!
        .entries.find(({ id }) => id === vaultResourceId)!
      const exportedDocuments = (await openWikiVault(exportedVault, password)).find(
        ({ id }) => id === documentsBundleId
      ) as ResourceBundle
      expect(exportedDocuments.entries[0]!.content.data).toContain(marker)
    } finally {
      dom.window.close()
    }
  } finally {
    await fs.rm(outputFile, { force: true })
  }
})
