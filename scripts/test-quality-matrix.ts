import { createResourcePackageSnapshot, type ResourceSnapshot } from '@lite-wiki/core'
import { compileLocalCssModule, createLocalCssModuleSource } from '@lite-wiki/css-modules'
import { compilePreviewRequest, createPreviewCompilerCache } from '@lite-wiki/preview/preview-compiler.ts'
import {
  collectDynamicImportDiagnostics,
  collectModuleRequests,
  collectModuleSpecifiers,
  createRecordCatalog,
  rewriteDynamicImportExpressions,
  rewriteModuleRequests,
} from '@lite-wiki/runtime'
import {
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath,
} from '@lite-wiki/wiki-domain/component-imports.ts'
import assert from 'node:assert/strict'
import '../packages/core/src/compiler.ts'
import '@lite-wiki/preview/preview-compiler-vendor.ts'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { buildResourceComponents } from '../packages/plugin-cli/src/build/resources.ts'
import { createLiteWikiBuildReport } from './lib/build-report.ts'
import { assertRuntimeResourceReferences } from './lib/checks.ts'
import { buildHtml } from './lib/html.ts'
import { checkPerformanceBudget, defaultPerformanceBudget } from './lib/performance-budget.ts'
import { resolveFixtureResourcePackage } from './lib/resource-packages.ts'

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
      expected: ['./Good.tsx'],
    },
    { source: "const text = `import Fake from './Fake.tsx'`; import Good from './Good.tsx'", expected: ['./Good.tsx'] },
    { source: "export { default as Button } from './Button.tsx'", expected: ['./Button.tsx'] },
    { source: "const load = () => import('./Lazy.tsx')", expected: [] },
  ]

  for (const testCase of cases) {
    assert.deepEqual(collectModuleSpecifiers(testCase.source), testCase.expected)
  }

  const attributedSource =
    `import UserReact from 'react' with { liteWiki: 'user-resource' }\n` +
    `import JsonData from 'data.json' with { type: 'json' }\n` +
    `const load = () => import('lazy', { with: { liteWiki: 'user-resource' } })`
  assert.deepEqual(
    collectModuleRequests(attributedSource).map((request) => ({
      attributes: request.attributes,
      specifier: request.specifier,
    })),
    [
      { attributes: { liteWiki: 'user-resource' }, specifier: 'react' },
      { attributes: { type: 'json' }, specifier: 'data.json' },
      { attributes: { liteWiki: 'user-resource' }, specifier: 'lazy' },
    ],
  )
  assert.equal(
    rewriteModuleRequests(
      attributedSource,
      (request) => (request.attributes.liteWiki === 'user-resource' ? `blob:${request.specifier}` : null),
      { removeAttribute: 'liteWiki' },
    ),
    `import UserReact from 'blob:react'\nimport JsonData from 'data.json' with { type: 'json' }\n` +
      `const load = () => import('blob:lazy')`,
  )
  assert.deepEqual(collectDynamicImportDiagnostics('const load = () => import(resourceName)'), [19])
  const methodSource = 'const loader = { async import(id) { return id } }'
  assert.equal(
    rewriteDynamicImportExpressions(methodSource, () => '__liteWikiImport()'),
    methodSource,
  )
  const typedMethodSource = 'const loader = { import(id): Promise<unknown> { return Promise.resolve(id) } }'
  assert.equal(
    rewriteDynamicImportExpressions(typedMethodSource, () => '__liteWikiImport()'),
    typedMethodSource,
  )
  assert.equal(
    rewriteDynamicImportExpressions("const load = () => import('lazy')", () => '__liteWikiImport()'),
    'const load = () => __liteWikiImport()',
  )
  assert.equal(
    rewriteModuleRequests(`import value from 'data' with { liteWiki: 'other' }`, () => 'blob:data', {
      removeAttribute: 'liteWiki',
    }),
    `import value from 'blob:data' with { liteWiki: 'other' }`,
  )

  assert.equal(resolveComponentDependencyPath('../shared/Button.tsx', 'forms/Panel.tsx' as never), 'shared/Button.tsx')
  assert.equal(
    resolveLocalCssModuleFilePath('./Panel.module.css', 'forms/Panel.tsx' as never),
    'forms/Panel.module.css',
  )
}

function testRuntimeResolutionMatrix() {
  const records = [
    {
      id: '$:/dependencies/react.js',
      content: { mimeType: 'application/javascript', data: 'export default 2' },
      fields: { moduleAlias: 'react' },
      variant: 'original' as const,
      editable: false,
    },
    {
      id: '$:/core/data/example.txt',
      content: { mimeType: 'text/plain', data: 'plain text' },
      fields: {},
      variant: 'original' as const,
      editable: false,
    },
  ]
  const catalog = createRecordCatalog(records)
  assert.equal(catalog.resolve('react')?.id, '$:/dependencies/react.js')
  assert.equal(catalog.resolve('$:/dependencies/react.js')?.content.data, 'export default 2')
  assert.throws(
    () =>
      createRecordCatalog([
        ...records,
        {
          id: '$:/dependencies/other.js',
          content: { mimeType: 'application/javascript', data: 'export default 3' },
          fields: { moduleAlias: 'react' },
          variant: 'original',
          editable: false,
        },
      ]),
    /Runtime module specifier conflict/,
  )
}

function testResourceIdMatrix() {
  const dependencySnapshot = createResourcePackageSnapshot(
    [
      {
        id: '$:/dependencies/react.js',
        content: { mimeType: 'application/javascript', data: 'export default 1' },
        fields: { moduleAlias: 'react' },
        variant: 'original',
        editable: false,
      },
      {
        id: '$:/dependencies/react-jsx-runtime.js',
        content: { mimeType: 'application/javascript', data: 'export default 2' },
        fields: { moduleAlias: 'react/jsx-runtime' },
        variant: 'original',
        editable: false,
      },
    ],
    resolveFixtureResourcePackage,
  )
  const dependencyPackage = dependencySnapshot.find((root) => 'package' in root)
  if (!dependencyPackage || !('package' in dependencyPackage)) throw new Error('未生成 React 依赖资源包。')
  assert.equal(dependencyPackage.id, '$:/dependencies/react')
  assert.equal(dependencyPackage.entries.length, 2)
  assert.ok(dependencyPackage.entries.every((entry) => entry.id.startsWith('$:/dependencies/')))
}

function testHtmlExportMatrix() {
  const resourcePackageSnapshot: ResourceSnapshot = createResourcePackageSnapshot(
    [
      {
        id: '特殊内容',
        content: { mimeType: 'text/markdown', data: '<script>const value = "<script>"</script> & 内容' },
        fields: {},
        variant: 'original',
        editable: false,
      },
      {
        id: '$:/core/runtime/test.js',
        content: { mimeType: 'application/javascript', data: 'export default 1' },
        fields: { resourceType: 'module' },
        variant: 'original',
        editable: false,
      },
    ],
    resolveFixtureResourcePackage,
  )
  const html = buildHtml(resourcePackageSnapshot, 'console.log("boot")', '标题 <测试> & "引号"')
  assert.match(html, /<title>标题 &lt;测试&gt; &amp; &quot;引号&quot;<\/title>/)
  assert.match(html, /\\u003Cscript>const value/)
  const store = html.match(/data-lite-wiki="store"[^>]*>([\s\S]*?)<\/script>/)?.[1]
  assert.deepEqual(JSON.parse(store ?? ''), resourcePackageSnapshot)
  const resourceList = html.match(/<noscript data-lite-wiki="noscript">([\s\S]*?)<\/noscript>/)?.[1]
  assert.match(resourceList ?? '', /<ul>[\s\S]*<li>特殊内容<\/li>/)
  assert.match(resourceList ?? '', /<li>\$:\/core<\/li>/)
  assert.doesNotMatch(resourceList ?? '', /runtime\/test\.js/)
  assert.ok(html.indexOf('data-lite-wiki="bootstrap"') < html.indexOf('data-lite-wiki="noscript"'))
  assert.doesNotMatch(html, /application-resources|application-state|module-pack/)
}

function testRuntimeResourceReferenceMatrix() {
  const validRecord = {
    id: '$:/core/entry.js',
    content: {
      mimeType: 'application/javascript',
      data: 'import value from "$:/core/value.js"',
    },
    fields: {},
    variant: 'original' as const,
    editable: false,
  }
  const valueRecord = {
    ...validRecord,
    id: '$:/core/value.js',
    content: { ...validRecord.content, data: 'export default 1' },
  }
  assert.doesNotThrow(() => assertRuntimeResourceReferences([validRecord, valueRecord]))
  assert.throws(
    () =>
      assertRuntimeResourceReferences([
        {
          ...validRecord,
          content: { ...validRecord.content, data: 'import "$:/core/missing.js"' },
        },
      ]),
    /构建产物存在无效运行时模块引用：\$:\/core\/entry\.js -> \$:\/core\/missing\.js/,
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
    /跨文件 composes/,
  )

  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lite-wiki-css-matrix-'))
  try {
    const sourceDirectory = path.join(temporaryRoot, 'src')
    await fs.mkdir(sourceDirectory, { recursive: true })
    const cssFile = path.join(sourceDirectory, 'Panel.module.css')
    await fs.writeFile(cssFile, source, 'utf8')
    const builtResources = await buildResourceComponents([cssFile], sourceDirectory, new Map([['.css', 'text/css']]), {
      minify: false,
      pathMapper: (relativePath) => relativePath,
    })
    const builtModule = builtResources.find((resource) => resource.path === 'Panel.module.css')
    assert.ok(builtModule)
    assert.deepEqual(builtModule.fields, { resourceType: 'style' })
    const builtRuntimeModule = builtResources.find((resource) => resource.path === 'Panel.module.css.js')
    assert.ok(builtRuntimeModule)
    assert.equal(builtRuntimeModule.type, 'application/javascript')
    assert.deepEqual(builtRuntimeModule.fields, {
      cssModuleSource: 'Panel.module.css',
      resourceType: 'module',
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
        id: 'Button.tsx',
        kind: 'component' as const,
        path: 'Button.tsx',
        source: 'export default function Button() { return <button>Button</button> }',
        title: 'Button',
      },
    ],
    modules: [
      {
        moduleAlias: 'demo-dependency',
        path: '$:/dependencies/demo.js',
        text: 'export default 1',
        type: 'application/javascript',
      },
      {
        path: '$:/plugins/demo/runtime.js',
        text: 'export default 2',
        type: 'application/javascript',
      },
      {
        path: '$:/core/index.js',
        text: 'export const createPluginResourcePath = () => ""',
        type: 'application/javascript',
      },
      {
        path: '$:/plugins/@lite-wiki/preview/user.js',
        text: 'export const previewCompilerVersion = "preview-compiler-v1"',
        type: 'application/javascript',
      },
    ],
    styles: [],
    variables: [],
  }
  const markdown = await compilePreviewRequest({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/markdown',
      kind: 'document',
      path: 'Markdown',
      source: '# Markdown',
      title: 'Markdown',
    },
  })
  assert.match(markdown.current.source, /react\/jsx-runtime/)

  const mdx = await compilePreviewRequest({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/mdx',
      kind: 'document',
      path: 'MDX',
      source: "import Button from 'Button.tsx' with { liteWiki: 'user-resource' }\n\n<Button />",
      title: 'MDX',
    },
  })
  assert.deepEqual(mdx.current.dependencies, ['Button.tsx'])

  const dependency = await compilePreviewRequest({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/mdx',
      kind: 'document',
      path: 'Dependency',
      source:
        "import dependency from 'demo-dependency'\nimport runtime from '$:/plugins/demo/runtime.js'\n\n# Dependency",
      title: 'Dependency',
    },
  })
  assert.match(dependency.current.source, /demo-dependency/)

  const standardJson = await compilePreviewRequest({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/mdx',
      kind: 'document',
      path: 'StandardJson',
      source: "import data from 'data.json' with { type: 'json' }\n\n# Standard JSON",
      title: 'Standard JSON',
    },
  })
  assert.deepEqual(
    collectModuleRequests(standardJson.current.source).find((request) => request.specifier === 'data.json')?.attributes,
    { type: 'json' },
  )

  const publicApis = await compilePreviewRequest({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/mdx',
      kind: 'document',
      path: 'PublicApis',
      source:
        "import { createPluginResourcePath } from '@lite-wiki/core'\nimport { previewCompilerVersion } from '@lite-wiki/preview'\n\n# Public APIs",
      title: 'Public APIs',
    },
  })
  assert.match(publicApis.current.source, /@lite-wiki\/core/)
  assert.match(publicApis.current.source, /@lite-wiki\/preview/)

  const cache = createPreviewCompilerCache()
  const first = await compilePreviewRequest(
    {
      ...baseRequest,
      currentEntity: { contentType: 'text/mdx', kind: 'document', path: 'Cache', source: '# Cache', title: 'Cache' },
    },
    { cache },
  )
  const second = await compilePreviewRequest(
    {
      ...baseRequest,
      currentEntity: { contentType: 'text/mdx', kind: 'document', path: 'Cache', source: '# Cache', title: 'Cache' },
    },
    { cache },
  )
  assert.ok(first.cache.misses > 0)
  assert.ok(second.cache.hits > 0)
}

function testPerformanceBudgetMatrix() {
  const resourcePackageSnapshot: ResourceSnapshot = createResourcePackageSnapshot(
    [
      {
        id: '$:/core/main.js',
        content: { mimeType: 'application/javascript', data: 'x'.repeat(100) },
        fields: {},
        variant: 'original',
        editable: false,
      },
      {
        id: 'doc_test',
        content: { mimeType: 'text/markdown', data: 'x'.repeat(50) },
        fields: { resourceType: 'document' },
        variant: 'original',
        editable: false,
      },
      {
        id: 'Button.tsx',
        content: { mimeType: 'text/tsx', data: 'x'.repeat(20) },
        fields: { resourceType: 'component' },
        variant: 'original',
        editable: false,
      },
      {
        id: '$:/dependencies/react.js',
        content: { mimeType: 'application/javascript', data: 'x'.repeat(80) },
        fields: { resourceType: 'module', moduleAlias: 'react' },
        variant: 'original',
        editable: false,
      },
    ],
    resolveFixtureResourcePackage,
  )
  const report = createLiteWikiBuildReport({
    bootScript: 'x'.repeat(10),
    resourceSnapshot: resourcePackageSnapshot,
    html: '<!doctype html>',
  })
  assert.equal(report.totalResourceCount, 4)
  assert.equal(report.userComponentCount, 1)
  assert.equal(report.userDocumentCount, 1)
  assert.equal(report.largestModule.path, '$:/core/main.js')
  assert.deepEqual(checkPerformanceBudget(report), [])
  assert.equal(checkPerformanceBudget(report, { ...defaultPerformanceBudget, htmlBytes: 1 }).length, 1)
}
