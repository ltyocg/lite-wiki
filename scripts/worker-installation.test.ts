import { createPluginPackageManager, type ResourceStore } from '@lite-wiki/core'
import { type RuntimeApi, runtimeCompilerResourceId, runtimeGlobalSymbolDescription } from '@lite-wiki/runtime'
import { createWorkerExecutor, WorkerUnavailableError } from '@lite-wiki/worker-executor'
import { JSDOM } from 'jsdom'
import { mkdtempDisposable, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { expect, test, vi } from 'vitest'
import { applicationStateKey } from '../packages/core/src/application/update.ts'
import { buildPluginPackage } from '../tools/plugin-cli/src/plugin-build.ts'
import { inspectBuiltArtifact, withBuiltArtifact } from './lib/built-artifact.ts'
import { createContentWorkerHarness } from './lib/content-worker-harness.ts'
import { installAdoptedStyleSheetsStub, installAttributeStyleMapStub, installDialogStub } from './lib/dom-stubs.ts'
import { resolveFirstPartyPlugin } from './lib/first-party-plugin-catalog.ts'

async function openFile(html: string, worker: 'available' | 'absent' | 'blocked' = 'available') {
  const { bootstrap } = inspectBuiltArtifact(html)
  const dom = new JSDOM(html, { url: 'file:///offline.html', runScripts: 'outside-only', pretendToBeVisual: true })
  const { window } = dom
  const { document } = window
  document.documentElement.lang = 'en'
  window.scrollTo = () => {}
  window.HTMLElement.prototype.scrollIntoView = () => {}
  installAdoptedStyleSheetsStub(document)
  installDialogStub(document)
  const harness = createContentWorkerHarness(window)
  let blockedStarts = 0
  const fetch = vi.fn(() => {
    throw new Error('离线页面不应发出请求')
  })
  Object.assign(window, {
    Blob: harness.Blob,
    Worker:
      worker === 'available'
        ? harness.Worker
        : worker === 'blocked'
          ? class {
              constructor() {
                blockedStarts++
                throw new DOMException('Blocked by CSP', 'SecurityError')
              }
            }
          : undefined,
    structuredClone,
    TextEncoder,
    TextDecoder,
    fetch
  })
  Object.assign(window.URL, { createObjectURL: harness.createObjectURL, revokeObjectURL: harness.revokeObjectURL })
  let download: string | undefined
  window.HTMLAnchorElement.prototype.click = function () {
    download = harness.readSource(this.href)
  }
  installAttributeStyleMapStub(document)
  try {
    const context = dom.getInternalVMContext()
    await vm.runInContext(`(async () => {\n${bootstrap}\n})()`, context)
    expect(document.querySelector('[data-lite-wiki-bootstrap-error]')?.textContent).toBeUndefined()
    const api = Reflect.get(window, Symbol.for(runtimeGlobalSymbolDescription)) as RuntimeApi
    const singletons = api.getSharedSingletons()
    const runtimeState = singletons.get(applicationStateKey)!
    return {
      window,
      document,
      harness,
      runtimeState,
      get blockedStarts() {
        return blockedStarts
      },
      async packageManager() {
        const { resourceStore } = singletons.get(
          api.defineSharedKey<{ resourceStore: ResourceStore }>('lite-wiki.application-runtime-context')
        )!
        const { createPluginPackageManager: createBrowserPackageManager } = (await api
          .readRuntimeLoader()
          .import('$:/core/index.js')) as { createPluginPackageManager: typeof createPluginPackageManager }
        return createBrowserPackageManager(resourceStore)
      },
      install(archive: string) {
        const input = document.querySelector<HTMLInputElement>('main input[type=file]')!
        Object.defineProperty(input, 'files', {
          configurable: true,
          value: [new File([archive], 'resource-bundles.json')]
        })
        input.dispatchEvent(new window.Event('change', { bubbles: true }))
      },
      async compile(text: string, expected = text.toUpperCase()) {
        const form = document.querySelector('form')!
        form.querySelector('input')!.value = text
        form.querySelector('button')!.click()
        await vi.waitFor(() => expect(form.querySelector('output')?.value).toBe(expected))
      },
      async save(button = document.querySelector<HTMLButtonElement>('main button')!) {
        download = undefined
        button.click()
        return vi.waitFor(() => {
          expect(download).toBeDefined()
          return download!
        })
      },
      async close() {
        try {
          await runtimeState.current?.stop()
          expect(fetch).not.toHaveBeenCalled()
        } finally {
          window.close()
        }
      }
    }
  } catch (error) {
    window.close()
    throw error
  }
}

test.each([false, true])(
  '已生成的 Minimal HTML 离线补装内容编译器、执行、导出和重开（插件源码模式：%s）',
  async (source) => {
    const minimal = resolveFirstPartyPlugin('minimal-ui')
    await withBuiltArtifact('minimal-install', { pluginPackages: [minimal] }, async (originalHtml) => {
      const initial = inspectBuiltArtifact(originalHtml)
      expect(initial.plugins.map(({ id }) => id)).toEqual([minimal.manifest.id])
      expect(initial.bytes.workerExecutor).toBe(0)
      expect(initial.bytes.contentCompiler).toBe(0)

      await using archives = await mkdtempDisposable(path.join(os.tmpdir(), 'lite-wiki-offline-install-'))
      async function build(directory: string, name: string) {
        const built = await buildPluginPackage({
          packageDirectory: directory,
          outputDirectory: path.join(archives.path, name),
          source
        })
        return readFile(built.resourceBundleFile, 'utf8')
      }
      const compiler = await build('plugins/content-compiler', 'content-compiler')
      const consumer = await build('scripts/fixtures/preview-consumer', 'consumer')
      const page = await openFile(originalHtml)
      const consumerId = '@example/preview-consumer'
      const competingId = 'competing-compiler'
      const competingBundleId = `$:/plugins/${competingId}`
      const compilerEntry = `${competingBundleId}/content-modules.js`
      const archive = JSON.stringify([
        {
          id: competingBundleId,
          title: competingId,
          readonly: true,
          bundleType: 'plugin',
          enabled: false,
          manifest: { id: competingId, version: '1', pluginDependencies: [], contentModules: compilerEntry },
          entries: [
            {
              id: compilerEntry,
              readonly: true,
              fields: {},
              content: {
                mimeType: 'application/javascript',
                data: `export default (request) => request.kind === 'compiler' && request.contentType === 'text/x-uppercase' ? () => 'export default 0' : null`
              }
            }
          ]
        }
      ])
      let saved: string
      try {
        expect(page.document.querySelector('main h1')?.textContent).toBe('LiteWiki Minimal UI')
        const snapshot = () => page.document.querySelector('script[data-lite-wiki="store"]')!.textContent
        const before = snapshot()
        page.install(consumer)
        await vi.waitFor(() =>
          expect(page.document.querySelector('[role=status]')?.textContent).toMatch(
            /missing or disabled.*@lite-wiki\/content-compiler/
          )
        )
        expect(snapshot()).toBe(before)

        page.install(compiler)
        await vi.waitFor(() =>
          expect(page.document.querySelector('main ul')?.textContent).toContain('@lite-wiki/content-compiler')
        )
        expect(page.harness.contexts).toHaveLength(0)
        page.install(consumer)
        await vi.waitFor(() => expect(page.document.querySelector('form')).not.toBeNull())
        expect(page.harness.contexts).toHaveLength(0)
        await page.compile('first offline compile')
        expect(page.harness.contexts).toHaveLength(0)
        page.install(archive)
        await vi.waitFor(() => expect(page.document.querySelector('main ul')?.textContent).toContain(competingId))
        await page.compile(
          'conflict',
          `Error: Conflicting content module compilers for $:/example/message (text/x-uppercase): ${consumerId}, ${competingId}`
        )
        const packages = await page.packageManager()
        packages.setEnabled([competingId], false)
        await vi.waitFor(() => {
          expect(page.runtimeState.current?.plugins.map(({ id }) => id)).not.toContain(competingId)
          expect(page.document.querySelector('form')).not.toBeNull()
          expect(page.document.querySelector('main ul')?.textContent).not.toContain(competingId)
        })
        await page.compile('compile with disabled extension')
        saved = await page.save()
      } finally {
        await page.close()
      }

      const exported = inspectBuiltArtifact(saved)
      expect(exported.bootstrap).toBe(initial.bootstrap)
      expect(exported.store.getBundle('$:/core')).toEqual(initial.store.getBundle('$:/core'))
      expect(exported.aliases.get('@lite-wiki/content-compiler')).toBe(
        `$:/plugins/@lite-wiki/content-compiler/content-compiler.${source ? 'ts' : 'js'}`
      )
      expect(exported.plugins.find(({ id }) => id === '@example/preview-consumer')?.pluginDependencies).toEqual([
        '@lite-wiki/content-compiler'
      ])
      expect(exported.store.getBundle(competingBundleId)).toMatchObject({ enabled: false })
      const packages = createPluginPackageManager(exported.store)
      expect(() => packages.uninstall('@lite-wiki/content-compiler')).toThrow(/required by @example\/preview-consumer/)
      expect(() => packages.setEnabled(['@lite-wiki/content-compiler'], false)).toThrow(/missing or disabled/)
      expect(exported.store.revision).toBe(0)
      packages.uninstall('@example/preview-consumer')
      packages.uninstall('@lite-wiki/content-compiler')
      expect(exported.store.listResources({ prefix: '$:/plugins/@lite-wiki/content-compiler/' })).toEqual([])
      expect(exported.store.getResource(runtimeCompilerResourceId)).not.toBeNull()
      const reopened = await openFile(saved)
      try {
        expect(reopened.harness.contexts).toHaveLength(0)
        await reopened.compile('compile after reopening')
        expect(reopened.harness.contexts).toHaveLength(0)
      } finally {
        await reopened.close()
      }
    })
  },
  120_000
)
type WikiFile = Awaited<ReturnType<typeof openFile>>

test('独立执行器能运行与 Wiki、编译无关的任务，不需要内容编译包', async () => {
  await withBuiltArtifact(
    'worker-only',
    { pluginPackages: ['minimal-ui', 'worker-executor'].map(resolveFirstPartyPlugin) },
    async (html) => {
      const { store, bytes } = inspectBuiltArtifact(html)
      expect(bytes.contentCompiler).toBe(0)
      const entry = '$:/example/uppercase.js'
      store.writeResource(entry, {
        content: {
          mimeType: 'application/javascript',
          data: `export function createTask() {
      let count = 0
      return (text) => { if (!text) throw new Error('empty input'); return [text.toUpperCase(), ++count, typeof document] }
    }`
        },
        fields: {}
      })
      const harness = createContentWorkerHarness(globalThis)
      const controller = new AbortController()
      try {
        vi.stubGlobal('Worker', harness.Worker)
        vi.stubGlobal('Blob', harness.Blob)
        vi.stubGlobal('location', { protocol: 'file:' })
        vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
          if (!(blob instanceof Blob)) throw new Error('Expected a worker Blob')
          return harness.createObjectURL(blob)
        })
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(harness.revokeObjectURL)
        const executor = createWorkerExecutor<string, [string, number, string]>(
          store,
          () => ({ entry, modules: [], aliases: {} }),
          controller.signal
        )
        expect(await executor.run('one', controller.signal)).toEqual(['ONE', 1, 'undefined'])
        const failure = await executor.run('', controller.signal).catch((error) => error)
        expect(failure).toMatchObject({ message: 'empty input' })
        expect(failure).not.toBeInstanceOf(WorkerUnavailableError)
        expect(await executor.run('two', controller.signal)).toEqual(['TWO', 2, 'undefined'])
        expect(harness.contexts).toHaveLength(1)
      } finally {
        controller.abort()
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
      }
      expect(harness.activeWorkers).toBe(0)
    }
  )
})
const wait = (check: () => void) => vi.waitFor(check, { timeout: 8000 })
const home = '欢迎来到 LiteWiki'
const pane = '#wiki-editor section[aria-label="Preview"]'
async function changeWikiPlugins(doc: Document, change: () => void) {
  const root = doc.querySelector('[data-wiki-ui]')
  change()
  await wait(() => {
    expect(root?.isConnected).toBe(false)
    expect(doc.querySelector('[data-wiki-ui]')).not.toBeNull()
  })
}
function button(doc: Document, label: string) {
  const el = [...doc.querySelectorAll('button')].find((b) => b.textContent === label)
  if (!el) throw new Error(`Missing button: ${label}`)
  return el
}
const heading = (doc: Document, text: string) =>
  wait(() => expect(doc.querySelector('article h1')?.textContent).toBe(text))
async function edit(page: WikiFile) {
  button(page.document, 'Edit').click()
  await wait(() => expect(page.document.querySelector('#wiki-source')).not.toBeNull())
  return (text: string) => {
    const node = page.document.querySelector('#wiki-source')!
    Object.getOwnPropertyDescriptor(page.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(node, text)
    node.dispatchEvent(new page.window.Event('input', { bubbles: true }))
  }
}

// 读取与编辑走同一组操作，比较真正渲染出来的 DOM，而不是只断言后端调用了哪条路径。
async function exercisePages(page: WikiFile, title: string) {
  const doc = page.document
  await heading(doc, title)
  const article = () => doc.querySelector('article')!.innerHTML
  const markdown = article()
  expect(doc.querySelector('article a[href^="#page="]')).not.toBeNull()
  expect(doc.querySelector('article img')?.getAttribute('src')).toMatch(/^data:image\//)
  const mdx = [...doc.querySelectorAll<HTMLAnchorElement>('article a')].find((a) => a.textContent === 'MDX 示例')!
  page.window.location.hash = mdx.hash
  await wait(() => expect(doc.querySelector('article button')?.textContent).toContain('来自 Button.tsx'))
  const embedded = article()
  page.window.location.hash = new URLSearchParams({ page: '$:/components/ComposedPanel.tsx' }).toString()
  await wait(() => expect(doc.querySelector('article section[class] p')?.textContent).toBe('Local CSS Module'))
  const component = article()
  const typeComponent = await edit(page)
  typeComponent('export default (')
  await wait(() => expect(doc.querySelector(`${pane} [role=alert]`)).not.toBeNull())
  const diagnostic = doc.querySelector(`${pane} [role=alert]`)!.textContent
  button(doc, 'Cancel').click()
  page.window.location.hash = ''
  await heading(doc, title)
  const type = await edit(page)
  await wait(() => expect(doc.querySelector(`${pane} h1`)?.textContent).toBe(title))
  const checkbox = doc.querySelector<HTMLInputElement>('#wiki-editor input[type=checkbox]')!
  checkbox.click()
  await wait(() => expect(doc.querySelector(pane)).toBeNull())
  type('# Unsaved draft\n\n**Bold**')
  checkbox.click()
  await wait(() => expect(doc.querySelector(`${pane} h1`)?.textContent).toBe('Unsaved draft'))
  type('# Updated draft\n\n**Bold**')
  await wait(() => expect(doc.querySelector(`${pane} h1`)?.textContent).toBe('Updated draft'))
  const draft = doc.querySelector(`${pane} strong`)!.textContent
  button(doc, 'Cancel').click()
  await heading(doc, title)
  expect(article()).toBe(markdown)
  return { markdown, embedded, component, diagnostic, draft }
}

test.each([false, true])(
  '同一 HTML 离线安装、禁用、卸载 Worker 只切换执行线程；源码目标：%s',
  async (source) => {
    const wiki = resolveFirstPartyPlugin('wiki-ui'),
      id = '@lite-wiki/worker-executor'
    await withBuiltArtifact(
      'worker-optional',
      { pluginPackages: [wiki], sourcePlugins: source ? [wiki.manifest.id, '@lite-wiki/content-compiler'] : [] },
      async (html) => {
        const bare = inspectBuiltArtifact(html)
        expect(bare.bytes.workerExecutor).toBe(0)
        expect(bare.bytes.contentCompiler).toBeGreaterThan(0)
        expect(bare.aliases.has(id)).toBe(false)
        await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), 'wiki-worker-install-'))
        const { resourceBundleFile } = await buildPluginPackage({
          packageDirectory: 'plugins/worker-executor',
          outputDirectory: tmp.path,
          source
        })
        const archive = JSON.parse(await readFile(resourceBundleFile, 'utf8'))
        const page = await openFile(html)
        let enabled: string, disabled: string
        try {
          const doc = page.document
          const expected = await exercisePages(page, home)
          const toolbar = button(doc, 'Download HTML').closest('header')!
          expect(toolbar.textContent).not.toContain('Optional plugins')
          expect(page.harness.contexts).toHaveLength(0)
          const packages = await page.packageManager()
          await changeWikiPlugins(doc, () => packages.install(archive, { enabled: true, expectedId: id }))
          expect(await exercisePages(page, home)).toEqual(expected)
          expect(page.harness.contexts).toHaveLength(1)
          expect(page.harness.activeWorkers).toBe(1)
          expect(page.harness.taskCount).toBeGreaterThan(1)
          enabled = await page.save(button(doc, 'Download HTML'))
          await changeWikiPlugins(doc, () => packages.setEnabled([id], false))
          expect(await exercisePages(page, home)).toEqual(expected)
          expect(page.harness.activeWorkers).toBe(0)
          const type = await edit(page)
          type('# Saved locally\n\n**Bold**')
          await wait(() => expect(doc.querySelector(`${pane} h1`)?.textContent).toBe('Saved locally'))
          button(doc, 'Apply changes').click()
          await heading(doc, 'Saved locally')
          expect(doc.querySelector('article strong')?.textContent).toBe('Bold')
          disabled = await page.save(button(doc, 'Download HTML'))
        } finally {
          await page.close()
        }
        for (const environment of ['absent', 'blocked'] as const) {
          const reopened = await openFile(enabled, environment)
          try {
            await heading(reopened.document, home)
            const type = await edit(reopened)
            type('# Locally rendered')
            await wait(() =>
              expect(reopened.document.querySelector(`${pane} h1`)?.textContent).toBe('Locally rendered')
            )
            expect(reopened.harness.contexts).toHaveLength(0)
            expect(reopened.blockedStarts).toBe(environment === 'blocked' ? 1 : 0)
          } finally {
            await reopened.close()
          }
        }
        const reopened = await openFile(disabled)
        try {
          const doc = reopened.document
          await heading(doc, 'Saved locally')
          expect(reopened.harness.contexts).toHaveLength(0)
          const packages = await reopened.packageManager()
          await changeWikiPlugins(doc, () => packages.setEnabled([id], true))
          await heading(doc, 'Saved locally')
          expect(reopened.harness.activeWorkers).toBe(1)
          await changeWikiPlugins(doc, () => packages.uninstall(id))
          await heading(doc, 'Saved locally')
          expect(reopened.harness.activeWorkers).toBe(0)
          const saved = await reopened.save(button(doc, 'Download HTML'))
          expect(inspectBuiltArtifact(saved).bytes.workerExecutor).toBe(0)
          const copy = await openFile(saved, 'absent')
          try {
            await heading(copy.document, 'Saved locally')
            await edit(copy)
            await wait(() => expect(copy.document.querySelector(`${pane} h1`)?.textContent).toBe('Saved locally'))
          } finally {
            await copy.close()
          }
        } finally {
          await reopened.close()
        }
      }
    )
  },
  120_000
)
