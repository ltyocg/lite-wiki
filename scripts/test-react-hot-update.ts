import { type DependencyResourceBundle, ResourceStore } from '@lite-wiki/core'
import { applicationRuntimeContext } from '../packages/core/src/runtime.ts'
import { createStoreRuntimeCatalog } from '../packages/core/src/hot-reload.ts'
import { createEntityPreviewCompiler } from '../plugins/preview/src/document-module-runtime.ts'
import { compilePreviewRequest, serializePreviewDiagnostic } from '../plugins/preview/src/preview-compiler.ts'
import type { PreviewWorkerRequest } from '../plugins/preview/src/preview-types.ts'
import { getReactRefresh, disposeReactRefresh } from '@lite-wiki/react-refresh-transform/api'
import { packageManifest } from './lib/plugin-fixtures.ts'
import { instrumentReactRefresh } from '../plugins/react-refresh-transform/src/transform.ts'
import {
  createRuntimeModuleLoader,
  runtimeApi,
  defineSharedObjectKey,
  getOrCreateGlobalSharedObjectRegistry,
} from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'
import '../packages/core/src/compiler.ts'
import { JSDOM } from 'jsdom'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import '../plugins/preview/src/preview-compiler-vendor.ts'

const requirePreview = createRequire(new URL('../plugins/preview/package.json', import.meta.url))
const requireWorkspace = createRequire(new URL('../plugins/workspace-ui/package.json', import.meta.url))
const React = requirePreview('react') as typeof import('react')
testCompressedRefreshMarkers()
assert.equal(
  getOrCreateGlobalSharedObjectRegistry().get(defineSharedObjectKey('lite-wiki.react-refresh-active')),
  undefined,
  '导入入口不安装刷新服务',
)
const dom = new JSDOM('<!doctype html><html><head></head><body><main></main></body></html>', {
  pretendToBeVisual: true,
})
const descriptors = new Map<string, PropertyDescriptor | undefined>()
for (const name of [
  'window',
  'document',
  'navigator',
  'location',
  'HTMLElement',
  'Element',
  'Node',
  'Event',
  'CustomEvent',
  'EventTarget',
  'AbortController',
  'MutationObserver',
]) {
  descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  Object.defineProperty(globalThis, name, { configurable: true, value: Reflect.get(dom.window, name) })
}
const globals = globalThis as unknown as Record<string, unknown>
globals.IS_REACT_ACT_ENVIRONMENT = true
globals.__reactRefreshTest = { react: React, jsx: requirePreview('react/jsx-runtime') }
const module = (id: string, data: string, mimeType = 'application/javascript') => ({
  id,
  fields: {},
  content: { mimeType, data },
})
const dependency: DependencyResourceBundle = {
  id: '$:/dependencies/react',
  bundleType: 'dependency',
  title: 'react',
  version: React.version,
  moduleAliases: { react: '$:/dependencies/react.js', 'react/jsx-runtime': '$:/dependencies/react-jsx-runtime.js' },
  entries: [
    module('$:/dependencies/react.js', 'module.exports = globalThis.__reactRefreshTest.react'),
    module('$:/dependencies/react-jsx-runtime.js', 'module.exports = globalThis.__reactRefreshTest.jsx'),
  ]
}
const id = '$:/core/Counter.tsx'
const counterSource = (label: string, extra = false) => `
  import * as React from 'react'
  export default function Counter() {
    const [count, setCount] = React.useState(0)
    ${extra ? 'const [other] = React.useState(10)' : ''}
    return <button onClick={() => setCount(count + 1)}>${label}:{count}${extra ? '/{other}' : ''}</button>
  }
`
const store = new ResourceStore([dependency, module(id, counterSource('before'), 'text/tsx')])
const loader = createRuntimeModuleLoader(createStoreRuntimeCatalog(store), {
  runtimeCompiler: runtimeApi.readRuntimeCompiler(),
})
runtimeInitializationApi.setRuntimeBridge(store.exportItems(), loader.catalog, loader)
const openedDocuments: string[] = []
getReactRefresh()
// Renderer 必须在刷新钩子安装后加载。
const { createRoot } = requireWorkspace('react-dom/client') as typeof import('react-dom/client')
const root = createRoot(dom.window.document.querySelector('main')!)
const updates: Array<readonly string[]> = []
loader.subscribe((event) => {
  if (event.phase === 'after') updates.push(event.unaccepted)
})
const write = async (source: string, path = id, mimeType = 'text/tsx') => {
  applicationRuntimeContext.resourceStore.writeResource(path, { content: { mimeType, data: source }, fields: {} })
  await applicationRuntimeContext.hotUpdates.whenIdle()
}
const render = async (path = id) => {
  const module = await loader.import(path)
  await React.act(async () => root.render(React.createElement(module.default as import('react').ComponentType)))
}
const click = async () => {
  await React.act(async () =>
    dom.window.document.querySelector('button')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
  )
}
try {
  await render()
  await click()
  await click()
  assert.equal(dom.window.document.querySelector('button')!.textContent, 'before:2')
  await React.act(async () => write(counterSource('after')))
  assert.equal(dom.window.document.querySelector('button')!.textContent, 'after:2', '组件更新保留内部 useState')
  assert.deepEqual(updates.at(-1), [], '纯组件模块自动形成局部更新边界')
  const service = getReactRefresh()
  disposeReactRefresh()
  getReactRefresh()
  assert.equal(getReactRefresh().runtime, service.runtime, '宿主重建复用 React 的组件身份注册表')
  await React.act(async () => write(counterSource('restarted')))
  assert.equal(
    dom.window.document.querySelector('button')!.textContent,
    'restarted:2',
    '插件停止再启动后仍保留组件状态',
  )
  await React.act(async () => write(counterSource('reset', true)))
  assert.equal(dom.window.document.querySelector('button')!.textContent, 'reset:0/10', 'Hook 顺序改变会重置对应组件')
  const aliasSource = (label: string) => `
    import { useState as state, createElement as h } from 'react'
    export const AliasCounter = () => { const [n, setN] = state(0); return h('button', {onClick: () => setN(n + 1)}, '${label}:' + n) }
    export default AliasCounter
  `
  await React.act(async () => write(aliasSource('alias')))
  await click()
  await React.act(async () => write(aliasSource('alias-updated')))
  assert.equal(dom.window.document.querySelector('button')!.textContent, 'alias-updated:1', 'Hook 的导入别名也参与签名')
  const compiler = runtimeApi.readRuntimeCompiler()
  const compiled = compiler.transform(
    instrumentReactRefresh(aliasSource('compiled'), compiler.parse(aliasSource('compiled'), { typescript: true })),
    { filePath: id, transforms: ['typescript', 'jsx'] },
  )
  await React.act(async () => write(compiled))
  await click()
  await React.act(async () => write(compiled.replace('compiled:', 'edited:')))
  assert.equal(
    dom.window.document.querySelector('button')!.textContent,
    'edited:2',
    '编辑带刷新标记的构建产物仍保留状态',
  )
  const hookId = '$:/core/use-counter.ts'
  const hookSource = (offset: number, extra = false) => `
    import { useState } from 'react'
    export function useCounter() { const [n, setN] = useState(0); ${extra ? 'useState(10);' : ''} return [n + ${offset}, setN] }
  `
  await React.act(async () => write(hookSource(0), hookId, 'text/typescript'))
  const custom = `import * as React from 'react'; import {useCounter} from './use-counter.ts'
    export default function CustomCounter() { const [n, setN] = useCounter(); return <button onClick={() => setN(n + 1)}>custom:{n}</button> }
  `
  await React.act(async () => write(custom))
  await click()
  await React.act(async () => write(hookSource(10), hookId, 'text/typescript'))
  assert.equal(dom.window.document.querySelector('button')!.textContent, 'custom:11', '自定义 Hook 实现更新仍保留状态')
  await React.act(async () => write(hookSource(10, true), hookId, 'text/typescript'))
  assert.equal(
    dom.window.document.querySelector('button')!.textContent,
    'custom:10',
    '自定义 Hook 的结构变化也能正确重置状态',
  )
  await testNativePreviewState()
  const componentId = '$:/core/Boundary.tsx'
  const consumerId = '$:/core/boundary-consumer.ts'
  await React.act(async () => write('export default function Boundary() { return null }', componentId))
  await React.act(async () =>
    write(
      'import value from \'./Boundary.tsx\'; export const inspect = () => typeof value',
      consumerId,
      'text/typescript',
    )
  )
  await loader.import(consumerId)
  await React.act(async () => write('export default 123', componentId))
  assert.ok(updates.at(-1)?.includes(consumerId), '自动组件边界失效后继续传播到使用方')
  assert.equal(((await loader.import(consumerId)).inspect as () => string)(), 'number')
  console.log('React Fast Refresh 的 useState 保留、Hook 别名、构建产物编辑和自定义 Hook 更新测试通过。')
} finally {
  await React.act(async () => root.unmount())
  disposeReactRefresh()
  applicationRuntimeContext.hotUpdates.dispose()
  await loader.dispose()
  delete globals.__reactRefreshTest
  delete globals.IS_REACT_ACT_ENVIRONMENT
  dom.window.close()
  for (const [name, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else Reflect.deleteProperty(globalThis, name)
  }
}

async function testNativePreviewState(): Promise<void> {
  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  const originalBlob = Blob
  const originalCreateUrl = URL.createObjectURL
  const originalRevokeUrl = URL.revokeObjectURL

  class PreviewWorker extends EventTarget {
    terminated = false

    postMessage(message: PreviewWorkerRequest) {
      if (message.type !== 'compile') return
      void compilePreviewRequest(message.request).then(
        (result) => {
          if (!this.terminated)
            this.dispatchEvent(
              new dom.window.MessageEvent('message', {
                data: { type: 'compiled', requestId: message.requestId, result },
              })
            )
        },
        (error) => {
          if (!this.terminated)
            this.dispatchEvent(
              new dom.window.MessageEvent('message', {
                data: { type: 'failed', requestId: message.requestId, diagnostic: serializePreviewDiagnostic(error) },
              })
            )
        }
      )
    }

    terminate() {
      this.terminated = true
    }
  }

  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: PreviewWorker })
  Object.defineProperty(globalThis, 'Blob', {
    configurable: true,
    value: class {
      source: string

      constructor(parts: string[]) {
        this.source = parts.join('')
      }
    }
  })
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: (blob: { source: string }) =>
      `data:application/javascript,${encodeURIComponent(blob.source).replaceAll('\'', '%27')}`
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: () => {
    },
  })
  const store = new ResourceStore([
    dependency,
    module('$:/plugins/@lite-wiki/preview/preview-worker.js', ''),
    module('$:/plugins/@lite-wiki/preview/preview-worker-dom-shim.js', ''),
    module('$:/plugins/@lite-wiki/preview/preview-compiler-vendor.js', ''),
    module('$:/plugins/@lite-wiki/preview/user.js', 'export {}'),
    module('$:/core/compiler.js', ''),
  ])
  const controller = new AbortController()
  const compile = createEntityPreviewCompiler(store, {
    signal: controller.signal,
    worker: packageManifest('preview').workers[0],
    openDocument: (path) => {
      openedDocuments.push(path)
      return true
    },
  })
  const compileSource = (source: string, previewSource = '') =>
    compile({
      currentEntity: {
        kind: 'component',
        id: 'native-counter',
        path: 'NativeCounter.tsx',
        title: 'Native counter',
        contentType: 'text/tsx',
        source,
        previewSource,
      },
      userComponents: [],
      userStyles: [],
    })
  try {
    const first = await compileSource(counterSource('native'))
    await React.act(async () => root.render(React.createElement(first.default)))
    await click()
    await click()
    const second = await React.act(async () => compileSource(counterSource('native-updated')))
    await React.act(async () => root.render(React.createElement(second.default)))
    assert.equal(
      dom.window.document.querySelector('button')!.textContent,
      'native-updated:2',
      '实际 Preview 编译和 Blob 模块更新也保留内部状态',
    )
    await assert.rejects(compileSource('export default function Broken() { return <button/>'), /./)
    assert.equal(dom.window.document.querySelector('button')!.textContent, 'native-updated:2')
    const repaired = await React.act(async () => compileSource(counterSource('native-repaired')))
    await React.act(async () => root.render(React.createElement(repaired.default)))
    assert.equal(
      dom.window.document.querySelector('button')!.textContent,
      'native-repaired:2',
      '语法错误修复后继续保留之前的状态',
    )
    const reset = await React.act(async () => compileSource(counterSource('native-reset', true)))
    await React.act(async () => root.render(React.createElement(reset.default)))
    assert.equal(dom.window.document.querySelector('button')!.textContent, 'native-reset:0/10')
    const propsSource = `import * as React from 'react'
      export default function PropsCounter({label}) {
        const [count, setCount] = React.useState(0)
        return <button onClick={() => setCount(count + 1)}>{label}:{count}</button>
      }`
    const withProps = await React.act(async () =>
      compileSource(propsSource, 'export default { props: { label: "preview-props" } }')
    )
    await React.act(async () => root.render(React.createElement(withProps.default)))
    assert.equal(
      dom.window.document.querySelector('button')!.textContent,
      'preview-props:0',
      '预览配置不能覆盖组件的热更新身份',
    )
    await click()
    const updatedProps = await React.act(async () =>
      compileSource(propsSource, 'export default { props: { label: "preview-props-updated" } }')
    )
    await React.act(async () => root.render(React.createElement(updatedProps.default)))
    assert.equal(
      dom.window.document.querySelector('button')!.textContent,
      'preview-props-updated:1',
      '更新预览参数保留组件状态',
    )
    const navigation = await React.act(async () =>
      compileSource(
        'import { useOpenDocument } from \'@lite-wiki/preview/user\'; export default function Navigate() { const open = useOpenDocument(); return <button onClick={() => open(\'系统首页\')}>navigate</button> }',
      ),
    )
    await React.act(async () => root.render(React.createElement(navigation.default)))
    await click()
    assert.equal(openedDocuments.at(-1), '系统首页', '用户 API 的复制模块保持命令上下文身份并解析裸模块名')
  } finally {
    controller.abort()
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker)
    else Reflect.deleteProperty(globalThis, 'Worker')
    Object.defineProperty(globalThis, 'Blob', { configurable: true, value: originalBlob })
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreateUrl })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevokeUrl })
  }
}

function testCompressedRefreshMarkers(): void {
  const cases = [
    { tag: '\'$default\'', key: '\'\'' },
    { tag: '"$default"', key: '""' },
    { tag: '`$default`', key: '``' },
  ]
  for (const { tag, key } of cases) {
    const source = `function Counter(){return null}; $RefreshSig$()(Counter,${key},!1,()=>[]); $RefreshReg$(Counter,${tag}); export{Counter as default};`
    const compiler = runtimeApi.readRuntimeCompiler()
    const compiled = compiler.transform(instrumentReactRefresh(source, compiler.parse(source, {})), {
      filePath: 'compressed-counter.js',
      transforms: ['typescript', 'jsx', 'imports'],
    })
    const module = { exports: {} }
    const tags: string[] = []
    new Function('module', 'exports', '$RefreshReg$', '$RefreshSig$', compiled)(
      module,
      module.exports,
      (_type: unknown, id: string) => tags.push(id),
      () => () => {
      },
    )
    assert.deepEqual(tags, ['$default'])
  }
  const compiler = runtimeApi.readRuntimeCompiler()
  const source = 'export default function Counter() { return null }'
  const plain = compiler.transform(source, { filePath: 'counter.js', transforms: ['imports'] })
  assert.ok(!plain.includes('$Refresh'), 'Core 的通用编译不自动注入 React 刷新标记')
  const instrumented = compiler.transform(instrumentReactRefresh(source, compiler.parse(source, {})), {
    filePath: 'counter.js',
    transforms: ['imports'],
  })
  const module = { exports: {} }
  new Function('module', 'exports', instrumented)(module, module.exports)
  assert.equal(typeof (module.exports as { default?: unknown }).default, 'function', '构建模块在刷新插件安装前也可执行')
}
