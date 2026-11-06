import { createResourceBundleSnapshot, type DependencyResourceBundle, type StoreItem } from '@lite-wiki/core'
import { collectModuleRequests, createRecordCatalog } from '@lite-wiki/runtime'
import { JSDOM } from 'jsdom'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { parseRuntimeStoreItems, prepareRuntimeResources } from '../packages/boot/src/resources.ts'
import {
  compilePreviewRequest,
  createPreviewCompilerCache,
  type PreviewCompileRequest,
  type PreviewCompilerOptions,
  type PreviewContentHandler
} from '../packages/core/src/preview/compiler.ts'
import { buildResourceBundleItems } from '../packages/plugin-cli/src/build/resource-bundles.ts'
import { buildResourceComponents } from '../packages/plugin-cli/src/build/resources.ts'
import { compile as compileCssHandler } from '../plugins/css-modules/src/css-handler.ts'
import { compileLocalCssModule, createLocalCssModuleSource } from '../plugins/css-modules/src/runtime-css-module.ts'
import { compile as compileMdxHandler } from '../plugins/mdx/src/mdx-handler.ts'
import noscriptHtml from '../plugins/noscript/src/html.ts'
import { compile as compileJsxHandler } from '../plugins/react/src/jsx-handler.ts'
import { resolveDependency } from '../plugins/wiki-domain/src/preview-dependency-resolver.ts'
import { createLiteWikiBuildReport } from './lib/build-report.ts'
import { assertRuntimeResourceReferences } from './lib/checks.ts'
import { buildHtml } from './lib/html.ts'
import { checkPerformanceBudget, defaultPerformanceBudget } from './lib/performance-budget.ts'
import { packageManifest } from './lib/plugin-fixtures.ts'
import { resolveFixtureResourceBundle } from './lib/resource-bundles.ts'
import '../packages/core/src/platform/compiler.ts'

const noscriptPlugin = { id: packageManifest('noscript').id, html: noscriptHtml }

test('资源 ID 与依赖 Bundle 矩阵', { timeout: 180_000 }, testResourceIdMatrix)
test('运行时模块解析矩阵', { timeout: 180_000 }, testRuntimeResolutionMatrix)
test('HTML 导出矩阵', { timeout: 180_000 }, testHtmlExportMatrix)
test('运行时资源引用校验矩阵', { timeout: 180_000 }, testRuntimeResourceReferenceMatrix)
test('CSS Module 矩阵', { timeout: 180_000 }, testCssModuleMatrix)
test('Preview 编译矩阵', { timeout: 180_000 }, testPreviewMatrix)
test('性能预算矩阵', { timeout: 180_000 }, testPerformanceBudgetMatrix)

function testRuntimeResolutionMatrix() {
  const records = [
    {
      id: '$:/dependencies/react.js',
      content: { mimeType: 'application/javascript', data: 'export default 2' },
      fields: {},
      readonly: true
    },
    {
      id: '$:/core/data/example.txt',
      content: { mimeType: 'text/plain', data: 'plain text' },
      fields: {},
      readonly: true
    }
  ]
  const catalog = createRecordCatalog(records, {
    moduleAliases: { react: '$:/dependencies/react.js', 'react/index': '$:/dependencies/react.js' }
  })
  expect(catalog.resolve('react')?.id).toBe('$:/dependencies/react.js')
  expect(catalog.resolve('react/index')).toBe(catalog.resolve('react'))
  expect(catalog.resolve('$:/dependencies/react.js')?.content.data).toBe('export default 2')
  const coreRecord = {
    id: '$:/core/index.js',
    content: { mimeType: 'application/javascript', data: 'export default 3' }
  }
  expect(createRecordCatalog([coreRecord]).resolve('@lite-wiki/core'), 'Runtime 不按应用目录推导公开别名').toBe(null)
  expect(
    createRecordCatalog([coreRecord], { moduleAliases: { '@lite-wiki/core': coreRecord.id } }).resolve(
      '@lite-wiki/core'
    )?.id
  ).toBe(coreRecord.id)
  expect(() =>
    createRecordCatalog(
      [
        ...records,
        { id: '$:/core/index.js', content: { mimeType: 'application/javascript', data: 'export default 3' } }
      ],
      { moduleAliases: { '$:/core/index.js': '$:/dependencies/react.js' } }
    )
  ).toThrow(/Runtime module specifier conflict/)
  expect(() => createRecordCatalog([records[0]!, records[0]!])).toThrow(/Duplicate runtime resource id/)
}

function testResourceIdMatrix() {
  const dependencySnapshot = createResourceBundleSnapshot(
    [
      {
        id: '$:/dependencies/react.js',
        content: { mimeType: 'application/javascript', data: 'export default 1' },
        fields: {},
        readonly: true
      },
      {
        id: '$:/dependencies/react-jsx-runtime.js',
        content: { mimeType: 'application/javascript', data: 'export default 2' },
        fields: {},
        readonly: true
      }
    ],
    resolveFixtureResourceBundle
  )
  const dependencyBundle = dependencySnapshot.find((root) => 'bundleType' in root)
  if (!dependencyBundle || !('bundleType' in dependencyBundle)) throw new Error('未生成 React 依赖 Resource Bundle。')
  expect(dependencyBundle.id).toBe('$:/dependencies/react')
  expect(dependencyBundle.entries.length).toBe(2)
  expect(dependencyBundle.entries.every((entry) => entry.id.startsWith('$:/dependencies/'))).toBeTruthy()
  const expectedAliases = {
    react: '$:/dependencies/react.js',
    'react/jsx-runtime': '$:/dependencies/react-jsx-runtime.js'
  }
  expect((dependencyBundle as DependencyResourceBundle).moduleAliases).toStrictEqual(expectedAliases)

  const buildEntries = dependencyBundle.entries.map((entry) => ({
    path: entry.id,
    type: entry.content.mimeType,
    data: entry.content.data,
    moduleAlias: entry.id === expectedAliases.react ? 'react' : 'react/jsx-runtime'
  }))
  const builtItems = buildResourceBundleItems(buildEntries, {
    dependencyVersions: { react: 'test' },
    pluginDefinitions: []
  })
  expect((builtItems[0] as DependencyResourceBundle).moduleAliases).toStrictEqual(expectedAliases)
  const preparedResources = prepareRuntimeResources(parseRuntimeStoreItems(builtItems))
  const builtCatalog = createRecordCatalog(preparedResources.records, {
    moduleAliases: preparedResources.moduleAliases
  })
  expect(builtCatalog.resolve('react')?.id).toBe(expectedAliases.react)
  expect(builtCatalog.resolve('react/jsx-runtime')?.id).toBe(expectedAliases['react/jsx-runtime'])
  expect(() =>
    buildResourceBundleItems([...buildEntries, { ...buildEntries[0]!, path: '$:/dependencies/other.js' }], {
      dependencyVersions: { react: 'test' },
      pluginDefinitions: []
    })
  ).toThrow(/Module alias conflict/)
}

function testHtmlExportMatrix() {
  const resourceBundleSnapshot: StoreItem[] = createResourceBundleSnapshot(
    [
      {
        id: '特殊内容',
        content: { mimeType: 'text/markdown', data: '<script>const value = "<script>"</script> & 内容' },
        fields: {},
        readonly: true
      },
      {
        id: '$:/core/runtime/test.js',
        content: { mimeType: 'application/javascript', data: 'export default 1' },
        fields: { resourceType: 'module' },
        readonly: true
      }
    ],
    resolveFixtureResourceBundle
  )
  const html = buildHtml(resourceBundleSnapshot, 'console.log("boot")', [noscriptPlugin], '标题 <测试> & "引号"')
  const dom = new JSDOM(html)
  try {
    const document = dom.window.document
    expect(document.title).toBe('标题 <测试> & "引号"')
    const store = document.querySelector('script[data-lite-wiki="store"]')?.textContent
    expect(JSON.parse(store ?? '')).toStrictEqual(resourceBundleSnapshot)
    expect([...document.querySelectorAll('noscript li')].map((entry) => entry.textContent)).toStrictEqual([
      '特殊内容',
      '$:/core'
    ])
    expect([...document.body.children].map((node) => node.localName)).toStrictEqual(['script', 'script', 'noscript'])
  } finally {
    dom.window.close()
  }
  expect(html).not.toMatch(/application-resources|application-state|module-pack/)
}

function testRuntimeResourceReferenceMatrix() {
  const validRecord = {
    id: '$:/core/entry.js',
    content: {
      mimeType: 'application/javascript',
      data: 'import value from "$:/core/value.js"'
    },
    fields: {},
    readonly: true
  }
  const valueRecord = {
    ...validRecord,
    id: '$:/core/value.js',
    content: { ...validRecord.content, data: 'export default 1' }
  }
  expect(() => assertRuntimeResourceReferences([validRecord, valueRecord])).not.toThrow()
  expect(() =>
    assertRuntimeResourceReferences([
      {
        ...validRecord,
        content: { ...validRecord.content, data: 'import "$:/core/missing.js"' }
      }
    ])
  ).toThrow(/构建产物存在无效运行时模块引用：\$:\/core\/entry\.js -> \$:\/core\/missing\.js/)
}

async function testCssModuleMatrix() {
  const source = `
@keyframes pulse { from { opacity: 0; } to { opacity: 1; } }
:global(.page) .root,
[data-state="open"] .label { animation: pulse 1s; }
.button { composes: root; padding: 4px; }
@media (min-width: 400px) { .root { color: red; } }
@supports (display: grid) { .label { display: grid; } }
`
  const compiled = compileLocalCssModule(source, 'Panel.module.css')
  const runtimeModule = createLocalCssModuleSource(source, 'Panel.module.css')
  expect(compiled.classes.root ?? '').toMatch(/^lw_root_[A-Za-z0-9_-]+$/)
  expect(compiled.cssText).toMatch(/@keyframes lw_pulse_/)
  expect(compiled.cssText).toMatch(/@media \(min-width: 400px\)/)
  expect(compiled.cssText).toMatch(/\.page\s+\.lw_root_/)
  expect(runtimeModule).toMatch(/lite-wiki\.css-modules\.runtime/)
  expect(() =>
    compileLocalCssModule('.button { composes: root from "./Other.module.css"; }', 'Panel.module.css')
  ).toThrow(/Cross-file composes/)

  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lite-wiki-css-matrix-'))
  try {
    const sourceDirectory = path.join(temporaryRoot, 'src')
    await fs.mkdir(sourceDirectory, { recursive: true })
    const cssFile = path.join(sourceDirectory, 'Panel.module.css')
    await fs.writeFile(cssFile, source, 'utf8')
    const builtResources = await buildResourceComponents([cssFile], sourceDirectory, new Map([['.css', 'text/css']]), {
      minify: false,
      pathMapper: (relativePath) => relativePath
    })
    const builtModule = builtResources.find((resource) => resource.path === 'Panel.module.css')
    expect(builtModule).toBeTruthy()
    expect(builtModule!.fields).toStrictEqual({ resourceType: 'style' })
    const builtRuntimeModule = builtResources.find((resource) => resource.path === 'Panel.module.css.js')
    expect(builtRuntimeModule).toBeTruthy()
    expect(builtRuntimeModule!.type).toBe('application/javascript')
    expect(builtRuntimeModule!.fields).toStrictEqual({
      cssModuleSource: 'Panel.module.css',
      resourceType: 'module'
    })
    expect(builtRuntimeModule!.data).toMatch(/Symbol\.for\("lite-wiki\.runtime"\)/)
  } finally {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  }
}

async function testPreviewMatrix() {
  const handlerModules: Record<string, PreviewContentHandler> = {
    '$:/plugins/@lite-wiki/css-modules/css-handler.js': { compile: compileCssHandler },
    '$:/plugins/@lite-wiki/mdx/mdx-handler.js': { compile: compileMdxHandler },
    '$:/plugins/@lite-wiki/react/jsx-handler.js': { compile: compileJsxHandler }
  }
  const compile = (request: PreviewCompileRequest, options?: PreviewCompilerOptions) =>
    compilePreviewRequest(request, {
      loadContentHandler: (moduleId) => {
        const handler = handlerModules[moduleId]
        if (!handler) throw new Error('测试缺少 handler 模块：' + moduleId)
        return handler
      },
      loadDependencyResolver: () => ({ resolveDependency }),
      ...options
    })
  const baseRequest = {
    contentHandlers: {
      'text/css': '$:/plugins/@lite-wiki/css-modules/css-handler.js',
      'text/jsx': '$:/plugins/@lite-wiki/react/jsx-handler.js',
      'text/markdown': '$:/plugins/@lite-wiki/mdx/mdx-handler.js',
      'text/mdx': '$:/plugins/@lite-wiki/mdx/mdx-handler.js',
      'text/tsx': '$:/plugins/@lite-wiki/react/jsx-handler.js'
    },
    dependencyResolver: '$:/plugins/@lite-wiki/wiki-domain/preview-dependency-resolver.js',
    hostModules: ['react', 'react/jsx-runtime', '@lite-wiki/core', '@lite-wiki/workspace-ui/user'],
    importResolvers: ['documents'],
    modules: [
      {
        moduleAlias: 'demo-dependency',
        path: '$:/dependencies/demo.js',
        text: 'export default 1',
        type: 'application/javascript'
      },
      {
        path: '$:/plugins/demo/runtime.js',
        text: 'export default 2',
        type: 'application/javascript'
      },
      {
        path: '$:/core/index.js',
        text: 'export const createPluginResourcePath = () => ""',
        type: 'application/javascript'
      },
      {
        path: '$:/plugins/@lite-wiki/workspace-ui/user.js',
        text: 'export const useOpenDocument = () => async () => true',
        type: 'application/javascript'
      }
    ],
    pools: {
      components: [
        {
          contentType: 'text/tsx' as const,
          path: 'Button.tsx',
          pool: 'components' as const,
          source: 'export default function Button() { return <button>Button</button> }',
          title: 'Button.tsx'
        }
      ],
      documents: [] as Array<{
        contentType: string
        path: string
        pool: 'documents'
        source: string
        title: string
      }>
    },
    styles: []
  }
  const markdown = await compile({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/markdown',
      pool: 'documents',
      path: 'Markdown',
      source: '# Markdown',
      title: 'Markdown'
    }
  })
  expect(markdown.current.source).toMatch(/react\/jsx-runtime/)

  const mdx = await compile({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/mdx',
      pool: 'documents',
      path: 'MDX',
      source: 'import Button from \'$:/components/Button.tsx\'\n\n<Button />',
      title: 'MDX'
    }
  })
  expect(mdx.current.dependencies).toStrictEqual([{ path: 'Button.tsx', pool: 'components' }])

  const dependency = await compile({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/mdx',
      pool: 'documents',
      path: 'Dependency',
      source:
        "import dependency from 'demo-dependency'\nimport runtime from '$:/plugins/demo/runtime.js'\n\n# Dependency",
      title: 'Dependency'
    }
  })
  expect(dependency.current.source).toMatch(/demo-dependency/)

  const standardJson = await compile({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/mdx',
      pool: 'documents',
      path: 'StandardJson',
      source: "import data from 'data.json' with { type: 'json' }\n\n# Standard JSON",
      title: 'Standard JSON'
    }
  })
  expect(
    collectModuleRequests(standardJson.current.source).find((request) => request.specifier === 'data.json')?.attributes
  ).toStrictEqual({ type: 'json' })

  const publicApis = await compile({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/mdx',
      pool: 'documents',
      path: 'PublicApis',
      source:
        'import { createPluginResourcePath } from \'@lite-wiki/core\'\nimport { useOpenDocument } from \'@lite-wiki/workspace-ui/user\'\n\n# Public APIs',
      title: 'Public APIs'
    }
  })
  expect(publicApis.current.source).toMatch(/@lite-wiki\/core/)
  expect(publicApis.current.source).toMatch(/@lite-wiki\/workspace-ui\/user/)

  const cache = createPreviewCompilerCache()
  const first = await compile(
    {
      ...baseRequest,
      currentEntity: { contentType: 'text/mdx', pool: 'documents', path: 'Cache', source: '# Cache', title: 'Cache' }
    },
    { cache }
  )
  const second = await compile(
    {
      ...baseRequest,
      currentEntity: { contentType: 'text/mdx', pool: 'documents', path: 'Cache', source: '# Cache', title: 'Cache' }
    },
    { cache }
  )
  expect(first.cache.misses > 0).toBeTruthy()
  expect(second.cache.hits > 0).toBeTruthy()

  const runtimeNotes: {
    contentType: 'text/markdown'
    pool: 'documents'
    path: string
    source: string
    title: string
  } = {
    contentType: 'text/markdown',
    pool: 'documents',
    path: '系统首页/运行时说明',
    source: '# 运行时说明\n\n[返回首页](系统首页)',
    title: '运行时说明'
  }
  const documentImport = await compile({
    ...baseRequest,
    pools: { ...baseRequest.pools, documents: [runtimeNotes] },
    currentEntity: {
      contentType: 'text/mdx',
      pool: 'documents',
      path: '系统首页/写作说明/MDX 示例',
      source:
        'import RuntimeNotes from \'系统首页/运行时说明\' with { resolver: \'documents\' }\n\n# MDX 示例\n\n<RuntimeNotes />',
      title: 'MDX 示例'
    }
  })
  expect(documentImport.current.dependencies).toStrictEqual([{ path: '系统首页/运行时说明', pool: 'documents' }])
  expect(documentImport.pools.documents?.['系统首页/运行时说明']!.source).toMatch(/react\/jsx-runtime/)

  await expect(() =>
    compile({
      ...baseRequest,
      pools: {
        ...baseRequest.pools,
        documents: [
          runtimeNotes,
          {
            contentType: 'text/mdx',
            pool: 'documents',
            path: 'A',
            source: 'import B from \'B\' with { resolver: \'documents\' }\n\n# A',
            title: 'A'
          },
          {
            contentType: 'text/mdx',
            pool: 'documents',
            path: 'B',
            source: 'import A from \'A\' with { resolver: \'documents\' }\n\n# B',
            title: 'B'
          }
        ]
      },
      currentEntity: {
        contentType: 'text/mdx',
        pool: 'documents',
        path: 'A',
        source: 'import B from \'B\' with { resolver: \'documents\' }\n\n# A',
        title: 'A'
      }
    })
  ).rejects.toThrow(/Cyclic imports are not supported in pool documents/)

  await expect(() =>
    compile({
      ...baseRequest,
      pools: {
        ...baseRequest.pools,
        documents: [
          {
            contentType: 'text/mdx',
            pool: 'documents',
            path: 'Self',
            source: 'import Self from \'Self\' with { resolver: \'documents\' }\n\n# Self',
            title: 'Self'
          }
        ]
      },
      currentEntity: {
        contentType: 'text/mdx',
        pool: 'documents',
        path: 'Self',
        source: 'import Self from \'Self\' with { resolver: \'documents\' }\n\n# Self',
        title: 'Self'
      }
    })
  ).rejects.toThrow(/Cyclic imports are not supported in pool documents/)

  await expect(() =>
    compile({
      ...baseRequest,
      currentEntity: {
        contentType: 'text/mdx',
        pool: 'documents',
        path: 'InvalidBundle',
        source: 'import Broken from \'Broken.tsx\' with { resolver: \'foo\' }\n\n# Invalid',
        title: 'InvalidBundle'
      }
    })
  ).rejects.toThrow(/Unsupported resolver import attribute value/)

  await expect(() =>
    compile({
      ...baseRequest,
      importResolvers: [],
      currentEntity: {
        contentType: 'text/mdx',
        pool: 'documents',
        path: 'UnregisteredRule',
        source: 'import Missing from \'系统首页/运行时说明\' with { resolver: \'documents\' }\n\n# Missing',
        title: 'UnregisteredRule'
      }
    })
  ).rejects.toThrow(/Unsupported resolver import attribute value: documents \(available: none\)/)

  await expect(() =>
    compile({
      ...baseRequest,
      currentEntity: {
        contentType: 'text/mdx',
        pool: 'documents',
        path: 'MissingDocument',
        source: 'import Missing from \'不存在的文档\' with { resolver: \'documents\' }\n\n# Missing',
        title: 'MissingDocument'
      }
    })
  ).rejects.toThrow(/Entity not found for import in pool documents/)
}

function testPerformanceBudgetMatrix() {
  const resourceBundleSnapshot: StoreItem[] = createResourceBundleSnapshot(
    [
      {
        id: '$:/core/main.js',
        content: { mimeType: 'application/javascript', data: 'x'.repeat(100) },
        fields: {},
        readonly: true
      },
      {
        id: '55VqPoJH29YOgBbKhNNufG',
        content: { mimeType: 'text/markdown', data: 'x'.repeat(50) },
        fields: { resourceType: 'document' },
        readonly: true
      },
      {
        id: '0SIiyZQZkcsR1Sl5xf21Vd',
        content: { mimeType: 'text/tsx', data: 'x'.repeat(20) },
        fields: { resourceType: 'component', title: 'Button.tsx' },
        readonly: true
      },
      {
        id: '$:/dependencies/react.js',
        content: { mimeType: 'application/javascript', data: 'x'.repeat(80) },
        fields: { resourceType: 'module' },
        readonly: true
      }
    ],
    resolveFixtureResourceBundle
  )
  const report = createLiteWikiBuildReport({
    bootScript: 'x'.repeat(10),
    resourceItems: resourceBundleSnapshot,
    html: '<!doctype html>'
  })
  expect(report.totalResourceCount).toBe(4)
  expect(report.userComponentCount).toBe(1)
  expect(report.userDocumentCount).toBe(1)
  expect(report.largestModule.path).toBe('$:/core/main.js')
  expect(checkPerformanceBudget(report)).toStrictEqual([])
  expect(checkPerformanceBudget(report, { ...defaultPerformanceBudget, htmlBytes: 1 }).length).toBe(1)
}
