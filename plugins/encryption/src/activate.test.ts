// @vitest-environment jsdom

import { type PluginPreparationContext, ResourceStore, type StoreItem } from '@lite-wiki/core'
import {
  createRecordCatalogFrom,
  getRuntimeApi,
  getSharedSingletons,
  RuntimeModuleLoader,
  systemMainPath
} from '@lite-wiki/runtime'
import { getRuntimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { afterAll, afterEach, expect, test, vi } from 'vitest'
import { applicationRuntimeContext } from '../../../packages/core/src/application/runtime.ts'
import type { ApplicationRuntime } from '../../../packages/core/src/application/update.ts'
import { applicationStateKey } from '../../../packages/core/src/application/update.ts'
import '../../../packages/core/src/platform/compiler.ts'
import startApplication from '../../../packages/core/src/main.ts'
import { installAttributeStyleMapStub, installDialogStub, installPopoverStub } from '../../../scripts/lib/dom-stubs.ts'
import { fixtureApplicationHost, fixtureLocalization } from '../../../scripts/lib/localization-fixtures.ts'
import encryptionActivation from './activate.ts'
import en from './locales/en.json'
import zhCN from './locales/zh-CN.json'
import { lockScreenTag } from './lock-screen.ts'
import encryptionPreparation from './prepare.ts'
import { sealWikiContent, vaultResourceId, wikiVaultResourceType } from './seal.ts'

const password = '正确口令'
const encryptionId = '@lite-wiki/encryption'
const uiId = 'encryption-test-ui'
const uiEntry = `$:/plugins/${uiId}/ui.js`
const alternateUiId = 'encryption-test-alternate-ui'
const documentId = 'AbCdEfGhIjKlMnOpQrStUv'
const secret = '# 机密文档\n\n只有输入正确口令后才能读到。'
const documentEntry = {
  id: documentId,
  content: { mimeType: 'text/markdown', data: secret },
  fields: { resourceType: 'document', title: '机密标题', slug: 'secret', parentId: null }
}

installDialogStub(document)
installAttributeStyleMapStub(document)
const shownPopovers = installPopoverStub(document)
;(globalThis as Record<string, unknown>).__encryptionTest = {
  encryptionPreparation,
  encryptionActivation,
  start: startApplication
}

const resource = (id: string, data: string, mimeType = 'application/javascript') => ({
  id,
  content: { mimeType, data },
  fields: {}
})
const uiModule = `export default { mount() {
  const main = document.createElement('main')
  main.textContent = 'wiki'
  document.body.append(main)
} }`
const plainItems = [
  resource(systemMainPath, 'export default globalThis.__encryptionTest.start'),
  { id: '$:/documents', bundleType: 'documents', entries: [documentEntry] },
  {
    id: `$:/plugins/${encryptionId}`,
    readonly: true,
    bundleType: 'plugin',
    title: encryptionId,
    enabled: true,
    manifest: {
      id: encryptionId,
      version: '0.1.0',
      pluginDependencies: [],
      activate: `$:/plugins/${encryptionId}/activate.js`,
      prepare: `$:/plugins/${encryptionId}/prepare.js`
    },
    entries: [
      resource(
        `$:/plugins/${encryptionId}/activate.js`,
        'export default globalThis.__encryptionTest.encryptionActivation'
      ),
      resource(
        `$:/plugins/${encryptionId}/prepare.js`,
        'export default globalThis.__encryptionTest.encryptionPreparation'
      ),
      resource(`$:/plugins/${encryptionId}/locales/zh-CN.json`, JSON.stringify(zhCN), 'application/json'),
      resource(`$:/plugins/${encryptionId}/locales/en.json`, JSON.stringify(en), 'application/json')
    ]
  },
  {
    id: `$:/plugins/${uiId}`,
    bundleType: 'plugin',
    title: uiId,
    enabled: true,
    manifest: { id: uiId, version: '1.0.0', pluginDependencies: [encryptionId], ui: uiEntry },
    entries: [resource(uiEntry, uiModule)]
  },
  {
    id: `$:/plugins/${alternateUiId}`,
    bundleType: 'plugin',
    title: alternateUiId,
    enabled: true,
    manifest: {
      id: alternateUiId,
      version: '1.0.0',
      pluginDependencies: [],
      ui: `$:/plugins/${alternateUiId}/ui.js`
    },
    entries: [
      resource(
        `$:/plugins/${alternateUiId}/ui.js`,
        `export default { mount() { throw new Error('The alternate UI must not be chosen.') } }`
      )
    ]
  }
]
const sealedItems = await sealWikiContent(plainItems, password)

const initialStore = new ResourceStore(sealedItems)
const loader = new RuntimeModuleLoader(
  createRecordCatalogFrom(initialStore.listResources(), initialStore.listBundles()),
  {
    runtimeCompiler: getRuntimeApi().readRuntimeCompiler()
  }
)
getRuntimeInitializationApi().set(initialStore.exportItems(), loader.catalog, loader)

/** 卸载上一轮应用后重新启动；Store 与 Loader 在同一页面内共享，与真实打开的页面一致。 */
const restartApplication = (): Promise<ApplicationRuntime> => {
  const shared = getSharedSingletons()
  const state = shared.get(applicationStateKey)
  state?.hotUpdateController?.abort()
  document.head.querySelector('meta[name="lite-wiki-server"]')?.remove()
  document.body.replaceChildren()
  return Promise.resolve(state?.current?.stopRound()).then(() => {
    shared.delete(applicationStateKey, state)
    return startApplication()
  })
}

afterEach(async () => {
  const shared = getSharedSingletons()
  const state = shared.get(applicationStateKey)
  state?.hotUpdateController?.abort()
  await state?.current?.stopRound()
  shared.delete(applicationStateKey, state)
  document.head.querySelector('meta[name="lite-wiki-server"]')?.remove()
  document.body.replaceChildren()
  document.documentElement.lang = ''
})

afterAll(() => loader.close())

const lockScreen = () => document.querySelector(lockScreenTag)
const choiceDialog = () => document.querySelector('lw-ui-choice')
const submitPassword = (value: string) => {
  const shadow = lockScreen()!.shadowRoot!
  shadow.querySelector<HTMLInputElement>('input')!.value = value
  shadow.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}
const unlockWith = async (value: string) => {
  submitPassword(value)
  await vi.waitFor(() => expect(lockScreen()).toBeNull(), { timeout: 10_000 })
}
const alertText = () => lockScreen()!.shadowRoot!.querySelector('[role="alert"]')?.textContent
const preparationContext = (resourceStore: ResourceStore): PluginPreparationContext => ({
  pluginId: encryptionId,
  signal: new AbortController().signal,
  application: fixtureApplicationHost({
    resourceStore,
    document,
    localization: fixtureLocalization({
      en: { [`${encryptionId}:invalidVault`]: '加密内容已损坏，或由不支持的版本生成。' }
    })
  })
})

test('解锁框先于主界面选择；口令错误可重试，解锁并选定主界面后才还原内容，导出时重新封存', async () => {
  const starting = restartApplication()
  document.documentElement.lang = 'zh-CN'
  await vi.waitFor(() => expect(lockScreen()).not.toBeNull())
  expect(lockScreen()!.shadowRoot!.querySelector('h1')?.textContent).toBe('此 Wiki 已加密')
  expect(choiceDialog(), '解锁前不显示主界面选择').toBeNull()
  expect(document.querySelector('main')).toBeNull()
  expect(applicationRuntimeContext.resourceStore.getResource(documentId)).toBeNull()

  submitPassword('错误口令')
  await vi.waitFor(() => expect(alertText()).toBe('密码错误，请重试。'), { timeout: 10_000 })
  expect(lockScreen()).not.toBeNull()
  expect(applicationRuntimeContext.resourceStore.getResource(documentId)).toBeNull()

  submitPassword(password)
  await vi.waitFor(() => expect(lockScreen()).toBeNull(), { timeout: 10_000 })
  expect(choiceDialog(), '解锁后才显示主界面选择').not.toBeNull()
  expect(document.querySelector('main')).toBeNull()
  expect(applicationRuntimeContext.resourceStore.getResource(documentId), '选定主界面前不还原内容').toBeNull()
  choiceDialog()!.shadowRoot!.querySelector<HTMLButtonElement>(`button[value="${uiId}"]`)!.click()
  await starting
  expect(choiceDialog()).toBeNull()
  expect(document.querySelector('main')?.textContent).toBe('wiki')
  const store = applicationRuntimeContext.resourceStore
  expect(store.getBundle('$:/documents')?.entries).toStrictEqual([documentEntry])

  const runtime = getSharedSingletons().require(applicationStateKey).current!
  const exported = await runtime.host.transformSavedHtml(store.exportItems())
  expect(JSON.stringify(exported)).not.toContain('机密文档')
  const vault = exported
    .filter((item): item is Extract<StoreItem, { entries: unknown }> => 'entries' in item)
    .flatMap(({ entries }) => entries)
    .find(({ id }) => id === vaultResourceId)!
  expect(vault.fields).toStrictEqual({ resourceType: wikiVaultResourceType })
})

test('应用卸载后重新上锁，界面文案跟随页面语言，再次解锁不覆盖当前内容', async () => {
  document.documentElement.lang = 'en'
  const store = applicationRuntimeContext.resourceStore
  const edited = { ...documentEntry, content: { mimeType: 'text/markdown', data: '# 修改后的文档' } }
  store.writeBundle('$:/documents', { bundleType: 'documents', entries: [edited] })

  const starting = restartApplication()
  await vi.waitFor(() => expect(lockScreen()).not.toBeNull())
  expect(document.querySelector('main')).toBeNull()
  expect(lockScreen()!.shadowRoot!.querySelector('h1')?.textContent).toBe('This wiki is encrypted')

  submitPassword('wrong password')
  await vi.waitFor(() => expect(alertText()).toBe('Wrong password. Try again.'), { timeout: 10_000 })
  // 上一轮的选择已禁用备用主界面，重新启动时只剩一个主界面，不再询问。
  await unlockWith(password)
  await starting
  expect(choiceDialog()).toBeNull()
  expect(document.querySelector('main')?.textContent).toBe('wiki')
  expect(store.getBundle('$:/documents')?.entries).toStrictEqual([edited])
})

test('等待口令时取消启动会关闭解锁框，也不进入主界面选择', async () => {
  const starting = restartApplication()
  await vi.waitFor(() => expect(lockScreen()).not.toBeNull())

  getSharedSingletons().get(applicationStateKey)!.hotUpdateController!.abort()

  await expect(starting).rejects.toMatchObject({ name: 'AbortError' })
  expect(lockScreen()).toBeNull()
  expect(choiceDialog()).toBeNull()
  expect(document.querySelector('main')).toBeNull()
})

test('自托管服务的页面拒绝解锁', async () => {
  document.documentElement.lang = 'zh-CN'
  const starting = restartApplication()
  const meta = document.createElement('meta')
  meta.name = 'lite-wiki-server'
  document.head.append(meta)

  await expect(starting).rejects.toThrow('加密的 Wiki 不能通过自托管服务打开')

  expect(lockScreen()).toBeNull()
  expect(choiceDialog()).toBeNull()
  const notice = document.querySelector<HTMLElement>('body > [role="alert"]')!
  expect(notice.textContent).toBe('加密的 Wiki 不能通过自托管服务打开，请直接打开导出的 HTML 文件。')
  expect(notice.getAttribute('popover')).toBe('manual')
  expect(shownPopovers.has(notice)).toBe(true)

  getSharedSingletons().get(applicationStateKey)!.hotUpdateController!.abort()
  expect(notice.isConnected, '启动轮次结束时清理提示').toBe(false)
})

test('门封无法解读时终止启动，不留下解锁框并说明原因', async () => {
  document.documentElement.lang = 'zh-CN'
  const context = preparationContext(
    new ResourceStore([
      { id: vaultResourceId, readonly: true, content: { mimeType: 'application/json', data: '{}' }, fields: {} }
    ])
  )

  await expect(encryptionPreparation.prepare(context)).rejects.toThrow('加密内容已损坏，或由不支持的版本生成。')

  expect(lockScreen()).toBeNull()
})

test('没有门封时不需要启动准备，激活不改写导出', async () => {
  const resourceStore = new ResourceStore([])
  const context = preparationContext(resourceStore)

  expect(await encryptionPreparation.prepare(context)).toBeUndefined()
  expect(lockScreen()).toBeNull()

  const registerSavedHtmlTransform = vi.fn()
  await encryptionActivation.activate?.({
    pluginId: context.pluginId,
    signal: context.signal,
    application: fixtureApplicationHost({ document, resourceStore, localization: context.application.localization }),
    prepareResult: undefined,
    onDispose: vi.fn(),
    registerSavedHtmlTransform
  })
  expect(registerSavedHtmlTransform).not.toHaveBeenCalled()
})
