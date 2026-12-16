import { createPluginPackageManager } from '@lite-wiki/core'
import { type RuntimeApi, runtimeCompilerResourceId, runtimeGlobalSymbolDescription } from '@lite-wiki/runtime'
import { JSDOM } from 'jsdom'
import { mkdtempDisposable, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { expect, test, vi } from 'vitest'
import { applicationStateKey } from '../packages/core/src/application/update.ts'
import { buildPluginPackage } from '../tools/plugin-cli/src/plugin-build.ts'
import { inspectBuiltArtifact, withBuiltArtifact } from './lib/built-artifact.ts'
import { installAttributeStyleMapStub } from './lib/dom-stubs.ts'
import { resolveFirstPartyPlugin } from './lib/first-party-plugin-catalog.ts'
import { createPreviewWorkerHarness } from './lib/preview-worker-harness.ts'

async function openFile(html: string) {
  const { store, bootstrap } = inspectBuiltArtifact(html)
  const dom = new JSDOM(html, { url: 'file:///offline.html', runScripts: 'outside-only' })
  const { window } = dom
  const { document } = window
  const harness = createPreviewWorkerHarness(window)
  const fetch = vi.fn(() => {
    throw new Error('离线页面不应发出请求')
  })
  Object.assign(window, {
    Blob: harness.Blob,
    Worker: harness.Worker,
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
    // JSDOM 不能导入 Blob 模块，在同一 realm 运行该 HTML 自带的 Runtime Compiler，再运行其 Boot。
    const context = dom.getInternalVMContext()
    vm.runInContext(store.getResource(runtimeCompilerResourceId)!.content.data, context, {
      filename: runtimeCompilerResourceId
    })
    await vm.runInContext(`(async () => {\n${bootstrap}\n})()`, context)
    expect(document.querySelector('[data-lite-wiki-bootstrap-error]')?.textContent).toBeUndefined()
    expect(document.querySelector('main h1')?.textContent).toBe('LiteWiki Minimal UI')
    return {
      document,
      harness,
      install(archive: string) {
        const input = document.querySelector<HTMLInputElement>('main input[type=file]')!
        Object.defineProperty(input, 'files', {
          configurable: true,
          value: [new File([archive], 'resource-bundles.json')]
        })
        input.dispatchEvent(new window.Event('change', { bubbles: true }))
      },
      async compile(text: string) {
        const form = document.querySelector('form')!
        form.querySelector('input')!.value = text
        form.querySelector('button')!.click()
        await vi.waitFor(() => expect(form.querySelector('output')?.value).toBe(text.toUpperCase()))
      },
      async save() {
        document.querySelector<HTMLButtonElement>('main button')!.click()
        return vi.waitFor(() => {
          expect(download).toBeDefined()
          return download!
        })
      },
      async close() {
        try {
          const api = Reflect.get(window, Symbol.for(runtimeGlobalSymbolDescription)) as RuntimeApi
          await api.getSharedSingletons().get(applicationStateKey)?.current?.stop()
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
  '已生成的 Minimal HTML 离线补装、执行、导出和重开（插件源码模式：%s）',
  async (source) => {
    const minimal = resolveFirstPartyPlugin('minimal-ui')
    await withBuiltArtifact('minimal-install', { pluginPackages: [minimal] }, async (originalHtml) => {
      const initial = inspectBuiltArtifact(originalHtml)
      expect(initial.plugins.map(({ id }) => id)).toEqual([minimal.manifest.id])
      expect(initial.bytes.preview).toBe(0)

      await using archives = await mkdtempDisposable(path.join(os.tmpdir(), 'lite-wiki-offline-install-'))
      async function build(directory: string, name: string) {
        const built = await buildPluginPackage({
          packageDirectory: directory,
          outputDirectory: path.join(archives.path, name),
          source
        })
        return readFile(built.resourceBundleFile, 'utf8')
      }
      const preview = await build('plugins/preview', 'preview')
      const consumer = await build('scripts/fixtures/preview-consumer', 'consumer')
      const page = await openFile(originalHtml)
      let saved: string
      try {
        const snapshot = () => page.document.querySelector('script[data-lite-wiki="store"]')!.textContent
        const before = snapshot()
        page.install(consumer)
        await vi.waitFor(() =>
          expect(page.document.querySelector('[role=status]')?.textContent).toMatch(
            /missing or disabled.*@lite-wiki\/preview/
          )
        )
        expect(snapshot()).toBe(before)

        page.install(preview)
        await vi.waitFor(() =>
          expect(page.document.querySelector('main ul')?.textContent).toContain('@lite-wiki/preview')
        )
        expect(page.harness.contexts).toHaveLength(0)
        page.install(consumer)
        await vi.waitFor(() => expect(page.document.querySelector('form')).not.toBeNull())
        expect(page.harness.contexts).toHaveLength(0)
        await page.compile('first offline compile')
        expect(page.harness.contexts).toHaveLength(1)
        saved = await page.save()
      } finally {
        await page.close()
      }

      const exported = inspectBuiltArtifact(saved)
      expect(exported.bootstrap).toBe(initial.bootstrap)
      expect(exported.store.getBundle('$:/core')).toEqual(initial.store.getBundle('$:/core'))
      expect(exported.aliases.get('@lite-wiki/preview')).toBe(
        `$:/plugins/@lite-wiki/preview/preview.${source ? 'ts' : 'js'}`
      )
      expect(exported.plugins.find(({ id }) => id === '@example/preview-consumer')?.pluginDependencies).toEqual([
        '@lite-wiki/preview'
      ])
      const packages = createPluginPackageManager(exported.store)
      expect(() => packages.remove('@lite-wiki/preview')).toThrow(/required by @example\/preview-consumer/)
      expect(() => packages.setEnabled(['@lite-wiki/preview'], false)).toThrow(/missing or disabled/)
      expect(exported.store.revision).toBe(0)
      packages.remove('@example/preview-consumer')
      packages.remove('@lite-wiki/preview')
      expect(exported.store.listResources({ prefix: '$:/plugins/@lite-wiki/preview/' })).toEqual([])
      expect(exported.store.getResource(runtimeCompilerResourceId)).not.toBeNull()
      const reopened = await openFile(saved)
      try {
        expect(reopened.harness.contexts).toHaveLength(0)
        await reopened.compile('fresh worker after reopening')
        expect(reopened.harness.contexts).toHaveLength(1)
      } finally {
        await reopened.close()
      }
    })
  },
  120_000
)
