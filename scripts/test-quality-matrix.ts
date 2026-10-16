import { createHostedResourceUri, parseResourceUri, resolveResourceReference } from '@lite-wiki/core'
import { compilePreviewRequest, createPreviewCompilerCache } from '@lite-wiki/preview/preview-compiler.ts'
import { createLocalCssModuleSource } from '@lite-wiki/preview/runtime-css-module.ts'
import {
  collectModuleSpecifiers,
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath,
} from '@lite-wiki/wiki-domain/component-imports.ts'
import assert from 'node:assert/strict'
import '@lite-wiki/preview/preview-compiler-vendor.ts'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createLiteWikiBuildReport } from './lib/build-report.ts'
import { buildHtml } from './lib/html.ts'
import { checkPerformanceBudget, defaultPerformanceBudget } from './lib/performance-budget.ts'
import { buildResourceComponents } from './lib/resources.ts'
import type {
  LiteWikiApplicationResources,
  LiteWikiApplicationState,
  LiteWikiModulePack,
  LiteWikiResourceEntry,
} from './lib/types.ts'

testImportMatrix()
testResourceAddressMatrix()
testHtmlExportMatrix()
await testCssModuleMatrix()
await testPreviewMatrix()
testPerformanceBudgetMatrix()

console.log('完整测试矩阵和性能预算测试通过。')

function testImportMatrix() {
  const cases = [
    {
      name: '单引号 import',
      source: "import Button from './Button.tsx'",
      expected: ['./Button.tsx'],
    },
    {
      name: '双引号 import',
      source: 'import styles from "./Panel.module.css"',
      expected: ['./Panel.module.css'],
    },
    {
      name: '注释中的 import 不应匹配',
      source:
        "// import Broken from './Broken.tsx'\n/* import AlsoBroken from './AlsoBroken.tsx' */\nimport Good from './Good.tsx'",
      expected: ['./Good.tsx'],
    },
    {
      name: '模板字符串中的 import 不应匹配',
      source: "const text = `import Fake from './Fake.tsx'`; import Good from './Good.tsx'",
      expected: ['./Good.tsx'],
    },
    {
      name: 'export from',
      source: "export { default as Button } from './Button.tsx'",
      expected: ['./Button.tsx'],
    },
    {
      name: '动态 import 不在静态依赖闭包内',
      source: "const load = () => import('./Lazy.tsx')",
      expected: [],
    },
  ]

  for (const testCase of cases) {
    assert.deepEqual(collectModuleSpecifiers(testCase.source), testCase.expected, testCase.name)
  }

  assert.equal(
    resolveComponentDependencyPath('../shared/Button.tsx', 'lw://home/forms/Panel.tsx'),
    'lw://home/shared/Button.tsx',
  )
  assert.equal(
    resolveLocalCssModuleFilePath('./Panel.module.css', 'lw://home/forms/Panel.tsx'),
    'lw://home/forms/Panel.module.css',
  )
}

function testResourceAddressMatrix() {
  const address = createHostedResourceUri('home', '中文 页面/第一章')
  assert.equal(address, 'lw://home/%E4%B8%AD%E6%96%87%20%E9%A1%B5%E9%9D%A2/%E7%AC%AC%E4%B8%80%E7%AB%A0')
  assert.deepEqual(parseResourceUri(address), {
    canonicalUri: address,
    host: 'home',
    path: '中文 页面/第一章',
  })
  assert.deepEqual(parseResourceUri('lw://home/../secret'), {
    canonicalUri: 'lw://home/secret',
    host: 'home',
    path: 'secret',
  })
  assert.equal(createHostedResourceUri('home', 'assets/../Button.tsx'), 'lw://home/Button.tsx')
  assert.equal(parseResourceUri('lw://home/a?version=1'), null)
  assert.equal(parseResourceUri('lw://home/a#section'), null)
  assert.equal(parseResourceUri('lw://resource/legacy'), null)
  assert.equal(parseResourceUri('lw://unknown/value'), null)
  assert.equal(createHostedResourceUri('home', 'Button.tsx'), 'lw://home/Button.tsx')

  assert.deepEqual(resolveResourceReference('../shared/Button.tsx', ['shared/Button.tsx'], 'forms/Panel.tsx'), {
    address: {
      canonicalUri: 'lw://home/shared/Button.tsx',
      host: 'home',
      path: 'shared/Button.tsx',
    },
    entityPath: 'shared/Button.tsx',
  })
}

function testHtmlExportMatrix() {
  const entries: LiteWikiResourceEntry[] = [
    {
      path: 'lw://home/特殊内容',
      text: '<script>const value = "<script>"</script> & 内容',
      type: 'text/markdown',
    },
  ]
  const modulePack: LiteWikiModulePack = {
    modules: [
      {
        path: 'lw://system/runtime/test.js',
        text: 'export default 1',
        type: 'application/javascript',
      },
    ],
    schemaVersion: 1,
  }
  const applicationResources: LiteWikiApplicationResources = {
    entries: [],
    schemaVersion: 1,
  }
  const applicationState: LiteWikiApplicationState = {
    entries,
    schemaVersion: 1,
  }
  const html = buildHtml(
    applicationResources,
    applicationState,
    modulePack,
    'console.log("boot")',
    '标题 <测试> & "引号"',
  )
  assert.match(html, /<title>标题 &lt;测试&gt; &amp; &quot;引号&quot;<\/title>/)
  assert.match(html, /\\u003Cscript>const value/)
  assert.doesNotMatch(html, /data-schema-version=/)

  const resourcesStore = html.match(/data-lite-wiki-store="application-resources"[^>]*>([\s\S]*?)<\/script>/)?.[1]
  const stateStore = html.match(/data-lite-wiki-store="application-state"[^>]*>([\s\S]*?)<\/script>/)?.[1]
  const modulePackStore = html.match(/data-lite-wiki-store="module-pack"[^>]*>([\s\S]*?)<\/script>/)?.[1]
  assert.deepEqual(JSON.parse(resourcesStore ?? ''), applicationResources)
  assert.deepEqual(JSON.parse(stateStore ?? ''), applicationState)
  assert.deepEqual(JSON.parse(modulePackStore ?? ''), modulePack)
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
  const runtimeModule = createLocalCssModuleSource(source, 'lw://home/Panel.module.css')
  const classNames = [...runtimeModule.matchAll(/"([A-Za-z0-9_-]+)":"(lw_[A-Za-z0-9_-]+)"/g)].map((match) => match[2])
  assert.equal(classNames.length, 2)
  assert.match(runtimeModule, /@keyframes lw_pulse_/)
  assert.match(runtimeModule, /@media \(min-width: 400px\)/)
  assert.match(runtimeModule, /\.page\s+\.lw_root_/)
  assert.match(runtimeModule, /"button":"lw_button_[A-Za-z0-9_-]+ lw_root_[A-Za-z0-9_-]+"/)
  assert.doesNotMatch(runtimeModule, /\.global_/)
  assert.throws(
    () =>
      createLocalCssModuleSource('.button { composes: root from "./Other.module.css"; }', 'lw://home/Panel.module.css'),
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
      pathMapper: (relativePath) => `lw://home/${relativePath}`,
    })
    const builtModule = builtResources.find((resource) => resource.path === 'lw://home/Panel.module.css')
    assert.ok(builtModule)
    for (const className of classNames) assert.match(builtModule.text, new RegExp(className))
    assert.match(builtModule.text, /@keyframes lw_pulse_/)
    assert.match(builtModule.text, /@media/)
    assert.match(builtModule.text, /lw_button_[A-Za-z0-9_-]+ lw_root_[A-Za-z0-9_-]+/)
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
        path: 'lw://home/Button.tsx',
        source: 'export default function Button() { return <button>Button</button> }',
        title: 'Button',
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
      path: 'lw://home/Markdown',
      source: '# Markdown\n\n- one\n- two',
      title: 'Markdown',
    },
  })
  assert.match(markdown.current.source, /react\/jsx-runtime/)

  const mdx = await compilePreviewRequest({
    ...baseRequest,
    currentEntity: {
      contentType: 'text/mdx',
      kind: 'document',
      path: 'lw://home/MDX',
      source: "import Button from 'lw://home/Button.tsx'\n\n<Button />",
      title: 'MDX',
    },
  })
  assert.deepEqual(mdx.current.dependencies, ['lw://home/Button.tsx'])

  for (const contentType of ['text/jsx', 'text/tsx'] as const) {
    const component = await compilePreviewRequest({
      ...baseRequest,
      currentEntity: {
        contentType,
        id: `Panel.${contentType === 'text/jsx' ? 'jsx' : 'tsx'}`,
        kind: 'component',
        path: `lw://home/Panel.${contentType === 'text/jsx' ? 'jsx' : 'tsx'}`,
        source: 'export default function Panel() { return <section /> }',
        title: 'Panel',
      },
    })
    assert.match(component.current.source, /react\/jsx-runtime/)
  }

  await assert.rejects(
    () =>
      compilePreviewRequest({
        ...baseRequest,
        currentEntity: {
          contentType: 'text/tsx',
          id: 'Named.tsx',
          kind: 'component',
          path: 'lw://home/Named.tsx',
          previewSource: 'export default {}; export const props = {}',
          source: 'export default function Named() { return <div /> }',
          title: 'Named',
        },
      }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, 'component-preview-named-export-unsupported')
      return true
    },
  )

  await assert.rejects(
    () =>
      compilePreviewRequest({
        ...baseRequest,
        currentEntity: {
          contentType: 'text/tsx',
          id: 'Missing.tsx',
          kind: 'component',
          path: 'lw://home/Missing.tsx',
          source: "import Missing from 'lw://home/Nope.tsx'\nexport default Missing",
          title: 'Missing',
        },
      }),
    /未找到可导入的组件/,
  )

  await assert.rejects(
    () =>
      compilePreviewRequest({
        ...baseRequest,
        currentEntity: {
          contentType: 'text/tsx',
          id: 'Unsupported.tsx',
          kind: 'component',
          path: 'lw://home/Unsupported.tsx',
          source: "import React from 'some-package'\nexport default React.Fragment",
          title: 'Unsupported',
        },
      }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, 'unsupported-import')
      return true
    },
  )

  const cycleRequest = {
    ...baseRequest,
    components: [
      {
        contentType: 'text/tsx' as const,
        id: 'A.tsx',
        kind: 'component' as const,
        path: 'lw://home/A.tsx',
        source: "import B from './B.tsx'\nexport default B",
        title: 'A',
      },
      {
        contentType: 'text/tsx' as const,
        id: 'B.tsx',
        kind: 'component' as const,
        path: 'lw://home/B.tsx',
        source: "import A from './A.tsx'\nexport default A",
        title: 'B',
      },
    ],
    currentEntity: {
      contentType: 'text/mdx' as const,
      kind: 'document' as const,
      path: 'lw://home/Cycle',
      source: "import A from 'lw://home/A.tsx'\n\n<A />",
      title: 'Cycle',
    },
  }
  await assert.rejects(() => compilePreviewRequest(cycleRequest), /循环组件导入/)

  const cancelledCache = createPreviewCompilerCache()
  await assert.rejects(
    () =>
      compilePreviewRequest(
        {
          ...baseRequest,
          currentEntity: {
            contentType: 'text/mdx',
            kind: 'document',
            path: 'lw://home/Cancelled',
            source: '# Cancelled',
            title: 'Cancelled',
          },
        },
        { cache: cancelledCache, isCancelled: () => true },
      ),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, 'cancelled')
      return true
    },
  )
}

function testPerformanceBudgetMatrix() {
  const entries: LiteWikiResourceEntry[] = [
    {
      path: 'lw://system/main.js',
      text: 'x'.repeat(100),
      type: 'application/javascript',
    },
    {
      path: 'lw://state/workspace/documents.json',
      text: 'x'.repeat(50),
      type: 'application/json',
    },
    {
      path: 'lw://home/Button.tsx',
      attributes: { resourceType: 'component' },
      text: 'x'.repeat(20),
      type: 'text/tsx',
    },
  ]
  const modulePack: LiteWikiModulePack = {
    modules: [
      {
        path: 'lw://vendor/packages/react.js',
        text: 'x'.repeat(80),
        type: 'application/javascript',
      },
    ],
    schemaVersion: 1,
  }
  const report = createLiteWikiBuildReport({
    bootScript: 'x'.repeat(10),
    applicationResources: {
      entries: entries.filter((entry) => entry.path.startsWith('lw://system/')),
      schemaVersion: 1,
    },
    applicationState: {
      entries: entries.filter((entry) => !entry.path.startsWith('lw://system/')),
      schemaVersion: 1,
    },
    modulePack,
    html: '<!doctype html>',
  })
  assert.equal(report.totalResourceCount, 3)
  assert.equal(report.userComponentCount, 1)
  assert.equal(report.largestModule.path, 'lw://system/main.js')
  assert.deepEqual(checkPerformanceBudget(report), [])
  assert.equal(checkPerformanceBudget(report, { ...defaultPerformanceBudget, htmlBytes: 1 }).length, 1)
}
