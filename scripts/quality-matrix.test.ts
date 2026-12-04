import {
  createResourceBundleSnapshot,
  type DependencyResourceBundle,
  ResourceStore,
  type StoreItem
} from '@lite-wiki/core'
import { compileLocalCssModule } from '@lite-wiki/css-modules/api'
import { collectModuleRequests, createRecordCatalog, createRecordCatalogFrom } from '@lite-wiki/runtime'
import {
  type LiteWikiDocument,
  type LiteWikiUserComponentEntity,
  wikiContentModuleId,
  wikiContentModuleProviderId
} from '@lite-wiki/wiki-domain/helpers'
import { JSDOM } from 'jsdom'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { assert, expect, test } from 'vitest'
import {
  compilePreviewRequest,
  createPreviewCompilerCache,
  type PreviewCompileRequest,
  type PreviewCompilerOptions
} from '../packages/core/src/preview/compiler.ts'
import { buildResourceBundleItems } from '../packages/plugin-cli/src/build/resource-bundles.ts'
import { buildResourceComponents } from '../packages/plugin-cli/src/build/resources.ts'
import cssContentModules from '../plugins/css-modules/src/content-modules.ts'
import mdxContentModules from '../plugins/mdx/src/content-modules.ts'
import noscriptHtml from '../plugins/noscript/src/html.ts'
import reactContentModules from '../plugins/react/src/content-modules.ts'
import wikiContentModules from '../plugins/wiki-domain/src/content-modules.ts'
import { assertRuntimeResourceReferences } from './lib/checks.ts'
import { buildHtml } from './lib/html.ts'
import { packageManifest } from './lib/plugin-fixtures.ts'
import { resolveFixtureResourceBundle } from './lib/resource-bundles.ts'
import { fixtureComponent, fixtureDocument, fixtureWiki } from './lib/wiki-preview-fixtures.ts'
import '../packages/core/src/platform/compiler.ts'

const noscriptPlugin = { id: packageManifest('noscript').id, html: noscriptHtml }

test('资源 ID 与依赖 Bundle 矩阵', { timeout: 180_000 }, testResourceIdMatrix)
test('运行时模块解析矩阵', { timeout: 180_000 }, testRuntimeResolutionMatrix)
test('HTML 导出矩阵', { timeout: 180_000 }, testHtmlExportMatrix)
test('运行时资源引用校验矩阵', { timeout: 180_000 }, testRuntimeResourceReferenceMatrix)
test('CSS Module 矩阵', { timeout: 180_000 }, testCssModuleMatrix)
test('Preview 编译矩阵', { timeout: 180_000 }, testPreviewMatrix)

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
    react: '$:/dependencies/react.js',
    'react/index': '$:/dependencies/react.js'
  })
  expect(catalog.resolve('react')?.id).toBe('$:/dependencies/react.js')
  expect(catalog.resolve('react/index')).toBe(catalog.resolve('react'))
  expect(catalog.resolve('$:/dependencies/react.js')?.content.data).toBe('export default 2')
  const coreRecord = {
    id: '$:/core/index.js',
    content: { mimeType: 'application/javascript', data: 'export default 3' }
  }
  expect(createRecordCatalog([coreRecord]).resolve('@lite-wiki/core'), 'Runtime 不按应用目录推导公开别名').toBe(null)
  expect(createRecordCatalog([coreRecord], { '@lite-wiki/core': coreRecord.id }).resolve('@lite-wiki/core')?.id).toBe(
    coreRecord.id
  )
  expect(() =>
    createRecordCatalog(
      [
        ...records,
        { id: '$:/core/index.js', content: { mimeType: 'application/javascript', data: 'export default 3' } }
      ],
      { '$:/core/index.js': '$:/dependencies/react.js' }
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
    plugins: []
  })
  expect((builtItems[0] as DependencyResourceBundle).moduleAliases).toStrictEqual(expectedAliases)
  const builtStore = ResourceStore.fromSnapshot(builtItems)
  const builtCatalog = createRecordCatalogFrom(builtStore.listResources(), builtStore.listBundles())
  expect(builtCatalog.resolve('react')?.id).toBe(expectedAliases.react)
  expect(builtCatalog.resolve('react/jsx-runtime')?.id).toBe(expectedAliases['react/jsx-runtime'])
  expect(() =>
    buildResourceBundleItems([...buildEntries, { ...buildEntries[0]!, path: '$:/dependencies/other.js' }], {
      dependencyVersions: { react: 'test' },
      plugins: []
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
  const modulePath = 'Panel.module.css'
  const contentType = 'text/css'
  const compiled = compileLocalCssModule(source, modulePath)
  const compile = cssContentModules({ kind: 'compiler', contentType, path: modulePath }, undefined)
  assert(typeof compile === 'function')
  const runtimeModule = await compile(source, { contentType, path: modulePath, purpose: 'entity', title: modulePath })
  expect(compiled.classes.root ?? '').toMatch(/^lw_root_[A-Za-z0-9_-]+$/)
  expect(compiled.cssText).toMatch(/@keyframes lw_pulse_/)
  expect(compiled.cssText).toMatch(/@media \(min-width: 400px\)/)
  expect(compiled.cssText).toMatch(/\.page\s+\.lw_root_/)
  expect(runtimeModule).toMatch(/lite-wiki\.css-modules\.runtime/)
  expect(() => compileLocalCssModule('.button { composes: root from "./Other.module.css"; }', modulePath)).toThrow(
    /Cross-file composes/
  )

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
    expect(builtModule).toStrictEqual({ path: 'Panel.module.css', type: 'text/css', data: source })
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
  const contentModules = {
    [wikiContentModuleProviderId]: '$:/plugins/@lite-wiki/wiki-domain/content-modules.js',
    '@lite-wiki/mdx': '$:/plugins/@lite-wiki/mdx/content-modules.js',
    '@lite-wiki/react': '$:/plugins/@lite-wiki/react/content-modules.js'
  }
  const definitions = new Map<string, unknown>([
    [contentModules[wikiContentModuleProviderId], wikiContentModules],
    [contentModules['@lite-wiki/mdx'], mdxContentModules],
    [contentModules['@lite-wiki/react'], reactContentModules]
  ])
  const button = fixtureComponent('Button.tsx', 'export default function Button() { return <button>Button</button> }')
  const compile = (
    entry: LiteWikiDocument | LiteWikiUserComponentEntity,
    documents: LiteWikiDocument[] = [],
    options?: PreviewCompilerOptions
  ) => {
    const wiki = fixtureWiki({
      documents: entry.kind === 'document' ? [entry, ...documents] : documents,
      userComponents: entry.kind === 'component' ? [entry, button] : [button]
    })
    const request: PreviewCompileRequest = {
      entry: { provider: wikiContentModuleProviderId, id: wikiContentModuleId(entry) },
      contentModules,
      hostModules: [
        'react',
        'react/jsx-runtime',
        '@lite-wiki/mdx/components',
        '@lite-wiki/core',
        '@lite-wiki/wiki-ui/link'
      ],
      runtimeModules: ['$:/plugins/demo/runtime.js', '$:/components/Old.tsx'],
      runtimeAliases: ['demo-dependency'],
      snapshots: { [wikiContentModuleProviderId]: wiki }
    }
    return compilePreviewRequest(request, {
      loadContentModules: (id) => definitions.get(id),
      ...options
    })
  }
  const markdown = await compile(fixtureDocument('markdown', 'Markdown', '# Markdown', 'text/markdown'))
  expect(markdown.modules[markdown.current].source).toMatch(/react\/jsx-runtime/)

  const mdx = await compile(
    fixtureDocument('mdx', 'MDX', "import Button from '$:/components/Button.tsx'\n\n<Button />")
  )
  expect(mdx.modules[mdx.current].dependencies).toStrictEqual([wikiContentModuleId(button)])

  const dynamic = await compile(
    fixtureComponent('Lazy.tsx', 'export default async () => `button: ${(await import("./Button.tsx")).default.name}`')
  )
  expect(dynamic.modules[dynamic.current].dependencies).toEqual([wikiContentModuleId(button)])
  expect(dynamic.modules[dynamic.current].source).toContain(wikiContentModuleId(button))
  expect(dynamic.modules).toHaveProperty([wikiContentModuleId(button)])

  const runtime = await compile(
    fixtureDocument(
      'runtime',
      'Runtime',
      [
        "import dependency from 'demo-dependency'",
        "import runtime from '$:/plugins/demo/runtime.js'",
        "import data from 'data.json' with { type: 'json' }",
        "import { createPluginResourcePath } from '@lite-wiki/core'",
        "import { DocumentLink } from '@lite-wiki/wiki-ui/link'",
        '',
        '# Runtime'
      ].join('\n')
    )
  )
  const compiledRuntime = runtime.modules[runtime.current]
  expect(compiledRuntime.dependencies).toStrictEqual([])
  expect(collectModuleRequests(compiledRuntime.source).map((request) => request.specifier)).toEqual(
    expect.arrayContaining([
      'demo-dependency',
      '$:/plugins/demo/runtime.js',
      '@lite-wiki/core',
      '@lite-wiki/wiki-ui/link'
    ])
  )
  expect(
    collectModuleRequests(compiledRuntime.source).find((request) => request.specifier === 'data.json')?.attributes
  ).toStrictEqual({ type: 'json' })

  const cache = createPreviewCompilerCache()
  const entry = fixtureDocument('cache', 'Cache', '# Cache')
  expect((await compile(entry, [], { cache })).cache.misses).toBe(1)
  expect((await compile(entry, [], { cache })).cache.hits).toBe(1)

  const runtimeNotes = fixtureDocument(
    'runtime-notes',
    '系统首页/运行时说明',
    '# 运行时说明\n\n[返回首页](系统首页)',
    'text/markdown'
  )
  const documentImport = await compile(
    fixtureDocument(
      'document-import',
      'MDX 示例',
      "import RuntimeNotes from '系统首页/运行时说明' with { resolver: 'documents' }\n\n<RuntimeNotes />"
    ),
    [runtimeNotes]
  )
  expect(documentImport.modules[documentImport.current].dependencies).toStrictEqual([wikiContentModuleId(runtimeNotes)])
  expect(documentImport.modules[wikiContentModuleId(runtimeNotes)].source).toMatch(/react\/jsx-runtime/)

  const a = fixtureDocument('a', 'A', "import B from 'B' with { resolver: 'documents' }\n\n# A")
  const b = fixtureDocument('b', 'B', "import A from 'A' with { resolver: 'documents' }\n\n# B")
  await expect(compile(a, [b])).rejects.toMatchObject({ translationKey: '@lite-wiki/core:contentModuleCycle' })
  await expect(
    compile(fixtureDocument('self', 'Self', "import Self from 'Self' with { resolver: 'documents' }\n\n# Self"))
  ).rejects.toThrow(/Cyclic content module imports/)
  await expect(
    compile(
      fixtureDocument(
        'missing',
        'Missing',
        "import Missing from '不存在的文档' with { resolver: 'documents' }\n\n# Missing"
      )
    )
  ).rejects.toThrow(/Content module not found: 不存在的文档/)
  await expect(compile(fixtureComponent('Broken.tsx', '<div />'))).rejects.toMatchObject({
    translationKey: '@lite-wiki/react:jsxDefaultExportRequiredMessage'
  })
  await expect(
    compile(fixtureComponent('Draft.tsx', "import Old from './Old.tsx'; export default Old"))
  ).rejects.toMatchObject({ translationKey: '@lite-wiki/wiki-domain:contentModuleNotFound' })
}
