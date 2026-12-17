import { expect, test } from 'vitest'
import {
  analyzeTopLevelModuleExports,
  collectDynamicImportDiagnostics,
  collectModuleRequests,
  collectModuleSpecifiers,
  iteratePrecompiledRequests,
  rewriteDynamicImportExpressions,
  rewriteImportMetaExpressions,
  rewriteModuleRequests
} from './module-requests.ts'

test('模块导入收集与改写', () => {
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
    expect(collectModuleSpecifiers(testCase.source)).toStrictEqual(testCase.expected)
  }

  const attributedSource =
    `import UserReact from 'react' with { resolver: 'documents' }\n` +
    `import JsonData from 'data.json' with { type: 'json' }\n` +
    `const load = () => import('lazy', { with: { resolver: 'documents' } })`
  expect(
    collectModuleRequests(attributedSource).map((request) => ({
      attributes: request.attributes,
      specifier: request.specifier
    }))
  ).toStrictEqual([
    { attributes: { resolver: 'documents' }, specifier: 'react' },
    { attributes: { type: 'json' }, specifier: 'data.json' },
    { attributes: { resolver: 'documents' }, specifier: 'lazy' }
  ])
  expect(
    rewriteModuleRequests(
      attributedSource,
      (request) => (request.attributes.resolver !== undefined ? `blob:${request.specifier}` : null),
      { removeAttribute: 'resolver' }
    )
  ).toBe(
    `import UserReact from 'blob:react'\nimport JsonData from 'data.json' with { type: 'json' }\n` +
      `const load = () => import('blob:lazy')`
  )
  expect(collectDynamicImportDiagnostics('const load = () => import(resourceName)')).toStrictEqual([19])
  const methodSource = 'const loader = { async import(id) { return id } }'
  expect(rewriteDynamicImportExpressions(methodSource, () => '__liteWikiImport()')).toBe(methodSource)
  const typedMethodSource = 'const loader = { import(id): Promise<unknown> { return Promise.resolve(id) } }'
  expect(rewriteDynamicImportExpressions(typedMethodSource, () => '__liteWikiImport()')).toBe(typedMethodSource)
  expect(rewriteDynamicImportExpressions("const load = () => import('lazy')", () => '__liteWikiImport()')).toBe(
    'const load = () => __liteWikiImport()'
  )
  expect(
    rewriteModuleRequests(`import value from 'data' with { resolver: 'other' }`, () => 'blob:data', {
      removeAttribute: 'resolver'
    })
  ).toBe(
    // resolver 是运行时协议保留 key：任何值都随改写剥离，值的合法性由 Preview 校验。
    `import value from 'blob:data'`
  )
})

test('函数体只收集 Loader 调用，忽略字符串、注释和同名成员，保留压缩后的导入属性', () => {
  const source = [
    'const message = `require("text") ${require("static")}`',
    '/* __liteWikiImport("comment") */ object.require("method"); object.__liteWikiImport("method")',
    'const load = () => __liteWikiImport(`lazy`, {with:{type:`text`}})'
  ].join('\n')
  expect([...iteratePrecompiledRequests(source)]).toEqual([
    { specifier: 'static', attributes: {} },
    { specifier: 'lazy', attributes: { type: 'text' } }
  ])
  expect(collectModuleRequests(source)).toEqual([])
})

test('无分号的导出声明不会吃掉下一条导入，命名列表里的 from 不作分隔符', () => {
  const source = [
    'export const a = 1',
    'import "./info.txt" with { type: "text" }',
    'export { a }',
    'import 名称, { from as f } from "./from.js"',
    'export { from as g } from "./export.js"',
    'export * as 模块 from "./namespace.js"',
    'import type { Value } from "./types.js"',
    'import type from "./type-as-name.js"'
  ].join('\n')
  expect(collectModuleSpecifiers(source)).toEqual([
    './info.txt',
    './from.js',
    './export.js',
    './namespace.js',
    './types.js',
    './type-as-name.js'
  ])
  expect(collectModuleRequests(source)[0].attributes).toEqual({ type: 'text' })
})

test('遍历嵌套模板插值中的模块语法，但不进入模板文本或转义的插值', () => {
  const source = [
    'const value = `import("fake") \\${import("escaped")} ${`inner ${import("real")}`} ${import.meta.url}`',
    'const late = `name: ${import(specifier)}`'
  ].join('\n')
  expect(collectModuleRequests(source).map(({ specifier }) => specifier)).toEqual(['real'])
  expect(collectDynamicImportDiagnostics(source)).toEqual([source.indexOf('import(specifier)')])
  expect(rewriteDynamicImportExpressions(source, ({ argumentSource }) => `load(${argumentSource})`)).toBe(
    source.replace('import("real")', 'load("real")').replace('import(specifier)', 'load(specifier)')
  )
  expect(rewriteImportMetaExpressions(source, 'meta')).toBe(source.replace('import.meta.url', 'meta.url'))
})

test('块注释后的正则字面量不会误触后续引号或导入，顶层导出分析跳过注释与字符串', () => {
  const regexAfterComment = 'const fn = () => { return /* c */ /"import \\x"/g }\nimport Real from "./real.js"'
  expect(collectModuleSpecifiers(regexAfterComment)).toEqual(['./real.js'])

  expect(analyzeTopLevelModuleExports('/* export default 1 */\nexport default function A() {}')).toEqual({
    hasDefaultExport: true,
    hasNamedExport: false
  })
  expect(analyzeTopLevelModuleExports('const s = `\nexport const x = 1\n`; function A() {} export default A')).toEqual({
    hasDefaultExport: true,
    hasNamedExport: false
  })
  expect(analyzeTopLevelModuleExports('export type Props = { x: number }; export default function A() {}')).toEqual({
    hasDefaultExport: true,
    hasNamedExport: false
  })
  expect(analyzeTopLevelModuleExports('export const x = 1; export default function A() {}')).toEqual({
    hasDefaultExport: true,
    hasNamedExport: true
  })
  expect(
    analyzeTopLevelModuleExports("import styles from './Panel.module.css'\nexport default function A() {}")
  ).toEqual({
    hasDefaultExport: true,
    hasNamedExport: false
  })
})
