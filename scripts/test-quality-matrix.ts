import { createResourceBundleSnapshot, type DependencyResourceBundle, type StoreItem } from '@lite-wiki/core'
import {
  collectDynamicImportDiagnostics,
  collectModuleRequests,
  collectModuleSpecifiers,
  createRecordCatalog,
  rewriteDynamicImportExpressions,
  rewriteModuleRequests
} from '@lite-wiki/runtime'
import { resolveComponentDependencyPath, resolveLocalCssModuleFilePath } from '@lite-wiki/wiki-domain/helpers'
import { JSDOM } from 'jsdom'
import '../packages/core/src/compiler.ts'
import '../plugins/preview/src/preview-compiler-vendor.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseRuntimeStoreItems, prepareRuntimeResources } from '../packages/boot/src/resources.ts'
import { buildResourceBundleItems } from '../packages/plugin-cli/src/build/resource-bundles.ts'
import { buildResourceComponents } from '../packages/plugin-cli/src/build/resources.ts'
import { compileLocalCssModule, createLocalCssModuleSource } from '../plugins/css-modules/src/runtime-css-module.ts'
import noscriptHtml from '../plugins/noscript/src/html.ts'
import { compilePreviewRequest, createPreviewCompilerCache } from '../plugins/preview/src/preview-compiler.ts'
import { createLiteWikiBuildReport } from './lib/build-report.ts'
import { assertRuntimeResourceReferences } from './lib/checks.ts'
import { buildHtml } from './lib/html.ts'
import { checkPerformanceBudget, defaultPerformanceBudget } from './lib/performance-budget.ts'
import { packageManifest } from './lib/plugin-fixtures.ts'
import { resolveFixtureResourceBundle } from './lib/resource-bundles.ts'

const noscriptPlugin = { id: packageManifest('noscript').id, html: noscriptHtml }

testImportMatrix()
testResourceIdMatrix()
testRuntimeResolutionMatrix()
testHtmlExportMatrix()
testRuntimeResourceReferenceMatrix()
await testCssModuleMatrix()
await testPreviewMatrix()
testPerformanceBudgetMatrix()

console.log('完整测试矩阵和性能预算测试通过。')

function testImportMatrix() {
  const cases = [
    { source: "import Button from './Button.tsx'", expected: ['./Button.tsx'] },
    { source: 'import styles from "./Panel.module.css"', expected: ['./Panel.module.css'] },
    {
      source:
        "// import Broken from './Broken.tsx'\n/* import AlsoBroken from './AlsoBroken.tsx' */\nimport Good from './Good.tsx'",
      expected: ['./Good.tsx']
    },
    { source: "const text = `import Fake from './Fake.tsx'`; import Good from './Good.tsx'", expected: ['./Good.tsx'] },
    { source: "export { default as Button } from './Button.tsx'", expected: ['./Button.tsx'] },
    { source: "const load = () => import('./Lazy.tsx')", expected: [] }
  ]

  for (const testCase of cases) {
    assert.deepEqual(collectModuleSpecifiers(testCase.source), testCase.expected)
  }

  const attributedSource =
    `import UserReact from 'react' with { bundle: 'components' }\n` +
    `import JsonData from 'data.json' with { type: 'json' }\n` +
    `const load = () => import('lazy', { with: { bundle: 'documents' } })`
  assert.deepEqual(
    collectModuleRequests(attributedSource).map((request) => ({
      attributes: request.attributes,
      specifier: request.specifier
    })),
    [
      { attributes: { bundle: 'components' }, specifier: 'react' },
      { attributes: { type: 'json' }, specifier: 'data.json' },
      { attributes: { bundle: 'documents' }, specifier: 'lazy' }
    ]
  )
  assert.equal(
    rewriteModuleRequests(
      attributedSource,
      (request) => (request.attributes.bundle !== undefined ? `blob:${request.specifier}` : null),
      { removeAttribute: 'bundle' }
    ),
    `import UserReact from 'blob:react'\nimport JsonData from 'data.json' with { type: 'json' }\n` +
      `const load = () => import('blob:lazy')`
  )
  assert.deepEqual(collectDynamicImportDiagnostics('const load = () => import(resourceName)'), [19])
  const methodSource = 'const loader = { async import(id) { return id } }'
  assert.equal(
    rewriteDynamicImportExpressions(methodSource, () => '__liteWikiImport()'),
    methodSource
  )
  const typedMethodSource = 'const loader = { import(id): Promise<unknown> { return Promise.resolve(id) } }'
  assert.equal(
    rewriteDynamicImportExpressions(typedMethodSource, () => '__liteWikiImport()'),
    typedMethodSource
  )
  assert.equal(
    rewriteDynamicImportExpressions("const load = () => import('lazy')", () => '__liteWikiImport()'),
    'const load = () => __liteWikiImport()'
  )
  assert.equal(
    rewriteModuleRequests(`import value from 'data' with { bundle: 'other' }`, () => 'blob:data', {
      removeAttribute: 'bundle'
    }),
    // bundle 是运行时协议保留 key：任何值都随改写剥离，值的合法性由领域层校验。
    `import value from 'blob:data'`
  )

  assert.equal(resolveComponentDependencyPath('../shared/Button.tsx', 'forms/Panel.tsx' as never), 'shared/Button.tsx')
  assert.equal(
    resolveLocalCssModuleFilePath('./Panel.module.css', 'forms/Panel.tsx' as never),
    'forms/Panel.module.css'
  )
}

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
  assert.equal(catalog.resolve('react')?.id, '$:/dependencies/react.js')
  assert.equal(catalog.resolve('react/index'), catalog.resolve('react'))
  assert.equal(catalog.resolve('$:/dependencies/react.js')?.content.data, 'export default 2')
  const coreRecord = {
    id: '$:/core/index.js',
    content: { mimeType: 'application/javascript', data: 'export default 3' }
  }
  assert.equal(createRecordCatalog([coreRecord]).resolve('@lite-wiki/core'), null, 'Runtime 不按应用目录推导公开别名')
  assert.equal(
    createRecordCatalog([coreRecord], { moduleAliases: { '@lite-wiki/core': coreRecord.id } }).resolve(
      '@lite-wiki/core'
    )?.id,
    coreRecord.id
  )
  assert.throws(
    () =>
      createRecordCatalog(
        [
          ...records,
          { id: '$:/core/index.js', content: { mimeType: 'application/javascript', data: 'export default 3' } }
        ],
        { moduleAliases: { '$:/core/index.js': '$:/dependencies/react.js' } }
      ),
    /Runtime module specifier conflict/
  )
  assert.throws(() => createRecordCatalog([records[0]!, records[0]!]), /Duplicate runtime resource id/)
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
  assert.equal(dependencyBundle.id, '$:/dependencies/react')
  assert.equal(dependencyBundle.entries.length, 2)
  assert.ok(dependencyBundle.entries.every((entry) => entry.id.startsWith('$:/dependencies/')))
  const expectedAliases = {
    react: '$:/dependencies/react.js',
    'react/jsx-runtime': '$:/dependencies/react-jsx-runtime.js'
  }
  assert.deepEqual((dependencyBundle as DependencyResourceBundle).moduleAliases, expectedAliases)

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
  assert.deepEqual((builtItems[0] as DependencyResourceBundle).moduleAliases, expectedAliases)
  const preparedResources = prepareRuntimeResources(parseRuntimeStoreItems(builtItems))
  const builtCatalog = createRecordCatalog(preparedResources.records, {
    moduleAliases: preparedResources.moduleAliases
  })
  assert.equal(builtCatalog.resolve('react')?.id, expectedAliases.react)
  assert.equal(builtCatalog.resolve('react/jsx-runtime')?.id, expectedAliases['react/jsx-runtime'])
  assert.throws(
    () =>
      buildResourceBundleItems([...buildEntries, { ...buildEntries[0]!, path: '$:/dependencies/other.js' }], {
        dependencyVersions: { react: 'test' },
        pluginDefinitions: []
      }),
    /Module alias conflict/
  )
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
    assert.equal(document.title, '标题 <测试> & "引号"')
    const store = document.querySelector('script[data-lite-wiki="store"]')?.textContent
    assert.deepEqual(JSON.parse(store ?? ''), resourceBundleSnapshot)
    assert.deepEqual(
      [...document.querySelectorAll('noscript li')].map((entry) => entry.textContent),
      ['特殊内容', '$:/core']
    )
    assert.deepEqual(
      [...document.body.children].map((node) => node.localName),
      ['script', 'script', 'noscript']
    )
  } finally {
    dom.window.close()
  }
  assert.doesNotMatch(html, /application-resources|application-state|module-pack/)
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
  assert.doesNotThrow(() => assertRuntimeResourceReferences([validRecord, valueRecord]))
  assert.throws(
    () =>
      assertRuntimeResourceReferences([
        {
          ...validRecord,
          content: { ...validRecord.content, data: 'import "$:/core/missing.js"' }
        }
      ]),
    /构建产物存在无效运行时模块引用：\$:\/core\/entry\.js -> \$:\/core\/missing\.js/
  )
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
  assert.match(compiled.classes.root ?? '', /^lw_root_[A-Za-z0-9_-]+$/)
  assert.match(compiled.cssText, /@keyframes lw_pulse_/)
  assert.match(compiled.cssText, /@media \(min-width: 400px\)/)
  assert.match(compiled.cssText, /\.page\s+\.lw_root_/)
  assert.match(runtimeModule, /lite-wiki\.css-modules\.runtime/)
  assert.throws(
    () => compileLocalCssModule('.button { composes: root from "./Other.module.css"; }', 'Panel.module.css'),
    /跨文件 composes/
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
    assert.ok(builtModule)
    assert.deepEqual(builtModule.fields, { resourceType: 'style' })
    const builtRuntimeModule = builtResources.find((resource) => resource.path === 'Panel.module.css.js')
    assert.ok(builtRuntimeModule)
    assert.equal(builtRuntimeModule.type, 'application/javascript')
    assert.deepEqual(builtRuntimeModule.fields, {
      cssModuleSource: 'Panel.module.css',
      resourceType: 'module'
    })
    assert.match(builtRuntimeModule.data, /Symbol\.for\("lite-wiki\.runtime"\)/)
  } finally {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  }
}

async function testPreviewMatrix() {
  const baseRequest = {
    components: [
      {
        contentType: 'text/tsx' as const,
        kind: 'component' as const,
        path: 'Button.tsx',
        source: 'export default function Button() { return <button>Button</button> }',
        title: 'Button.tsx'
      }
    ],
    documents: [] as Array<{
      contentType: 'text/markdown' | 'text/mdx'
      kind: 'document'
      path: string
      source: string
      title: string
    }>,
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
        path: '$:/plugins/@lite-wiki/preview/user.js',
        text: 'export const previewCompilerVersion = "preview-compiler-v1"',
        type: 'application/javascript'
      }
    ],
    styles: []
  }
  const markdown = await compilePreviewRequest({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/markdown',
      kind: 'document',
      path: 'Markdown',
      source: '# Markdown',
      title: 'Markdown'
    }
  })
  assert.match(markdown.current.source, /react\/jsx-runtime/)

  const mdx = await compilePreviewRequest({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/mdx',
      kind: 'document',
      path: 'MDX',
      source: "import Button from 'Button.tsx' with { bundle: 'components' }\n\n<Button />",
      title: 'MDX'
    }
  })
  assert.deepEqual(mdx.current.dependencies, [{ bundle: 'components', path: 'Button.tsx' }])

  const dependency = await compilePreviewRequest({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/mdx',
      kind: 'document',
      path: 'Dependency',
      source:
        "import dependency from 'demo-dependency'\nimport runtime from '$:/plugins/demo/runtime.js'\n\n# Dependency",
      title: 'Dependency'
    }
  })
  assert.match(dependency.current.source, /demo-dependency/)

  const standardJson = await compilePreviewRequest({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/mdx',
      kind: 'document',
      path: 'StandardJson',
      source: "import data from 'data.json' with { type: 'json' }\n\n# Standard JSON",
      title: 'Standard JSON'
    }
  })
  assert.deepEqual(
    collectModuleRequests(standardJson.current.source).find((request) => request.specifier === 'data.json')?.attributes,
    { type: 'json' }
  )

  const publicApis = await compilePreviewRequest({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/mdx',
      kind: 'document',
      path: 'PublicApis',
      source:
        "import { createPluginResourcePath } from '@lite-wiki/core'\nimport { previewCompilerVersion } from '@lite-wiki/preview'\n\n# Public APIs",
      title: 'Public APIs'
    }
  })
  assert.match(publicApis.current.source, /@lite-wiki\/core/)
  assert.match(publicApis.current.source, /@lite-wiki\/preview/)

  const cache = createPreviewCompilerCache()
  const first = await compilePreviewRequest(
    {
      ...baseRequest,
      currentEntity: { contentType: 'text/mdx', kind: 'document', path: 'Cache', source: '# Cache', title: 'Cache' }
    },
    { cache }
  )
  const second = await compilePreviewRequest(
    {
      ...baseRequest,
      currentEntity: { contentType: 'text/mdx', kind: 'document', path: 'Cache', source: '# Cache', title: 'Cache' }
    },
    { cache }
  )
  assert.ok(first.cache.misses > 0)
  assert.ok(second.cache.hits > 0)

  const runtimeNotes: { contentType: 'text/markdown'; kind: 'document'; path: string; source: string; title: string } =
    {
      contentType: 'text/markdown',
      kind: 'document',
      path: '系统首页/运行时说明',
      source: '# 运行时说明\n\n[返回首页](系统首页)',
      title: '运行时说明'
    }
  const documentImport = await compilePreviewRequest({
    ...baseRequest,
    documents: [runtimeNotes],
    currentEntity: {
      contentType: 'text/mdx',
      kind: 'document',
      path: '系统首页/写作说明/MDX 示例',
      source:
        "import RuntimeNotes from '系统首页/运行时说明' with { bundle: 'documents' }\n\n# MDX 示例\n\n<RuntimeNotes />",
      title: 'MDX 示例'
    }
  })
  assert.deepEqual(documentImport.current.dependencies, [{ bundle: 'documents', path: '系统首页/运行时说明' }])
  assert.match(documentImport.documents['系统首页/运行时说明']!.source, /react\/jsx-runtime/)

  await assert.rejects(
    () =>
      compilePreviewRequest({
        ...baseRequest,
        documents: [
          runtimeNotes,
          {
            contentType: 'text/mdx',
            kind: 'document',
            path: 'A',
            source: "import B from 'B' with { bundle: 'documents' }\n\n# A",
            title: 'A'
          },
          {
            contentType: 'text/mdx',
            kind: 'document',
            path: 'B',
            source: "import A from 'A' with { bundle: 'documents' }\n\n# B",
            title: 'B'
          }
        ],
        currentEntity: {
          contentType: 'text/mdx',
          kind: 'document',
          path: 'A',
          source: "import B from 'B' with { bundle: 'documents' }\n\n# A",
          title: 'A'
        }
      }),
    /循环文档导入/
  )

  await assert.rejects(
    () =>
      compilePreviewRequest({
        ...baseRequest,
        documents: [
          {
            contentType: 'text/mdx',
            kind: 'document',
            path: 'Self',
            source: "import Self from 'Self' with { bundle: 'documents' }\n\n# Self",
            title: 'Self'
          }
        ],
        currentEntity: {
          contentType: 'text/mdx',
          kind: 'document',
          path: 'Self',
          source: "import Self from 'Self' with { bundle: 'documents' }\n\n# Self",
          title: 'Self'
        }
      }),
    /循环文档导入/
  )

  await assert.rejects(
    () =>
      compilePreviewRequest({
        ...baseRequest,
        currentEntity: {
          contentType: 'text/mdx',
          kind: 'document',
          path: 'InvalidBundle',
          source: "import Broken from 'Broken.tsx' with { bundle: 'foo' }\n\n# Invalid",
          title: 'InvalidBundle'
        }
      }),
    /不支持的 bundle 导入属性值/
  )

  await assert.rejects(
    () =>
      compilePreviewRequest({
        ...baseRequest,
        currentEntity: {
          contentType: 'text/mdx',
          kind: 'document',
          path: 'MissingDocument',
          source: "import Missing from '不存在的文档' with { bundle: 'documents' }\n\n# Missing",
          title: 'MissingDocument'
        }
      }),
    /未找到可导入的文档/
  )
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
        id: '3f1a2b4c-5d6e-4f7a-8b9c-0d1e2f3a4b5c',
        content: { mimeType: 'text/markdown', data: 'x'.repeat(50) },
        fields: { resourceType: 'document' },
        readonly: true
      },
      {
        id: '7c8d9e0f-1a2b-4c3d-8e9f-0a1b2c3d4e5f',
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
  assert.equal(report.totalResourceCount, 4)
  assert.equal(report.userComponentCount, 1)
  assert.equal(report.userDocumentCount, 1)
  assert.equal(report.largestModule.path, '$:/core/main.js')
  assert.deepEqual(checkPerformanceBudget(report), [])
  assert.equal(checkPerformanceBudget(report, { ...defaultPerformanceBudget, htmlBytes: 1 }).length, 1)
}
