import { expect, test } from 'vitest'
import {
  collectDynamicImportDiagnostics,
  collectModuleRequests,
  collectModuleSpecifiers,
  rewriteDynamicImportExpressions,
  rewriteModuleRequests
} from './module-requests.ts'

test('模块导入收集与改写', () => {
  const cases = [
    { source: 'import Button from \'./Button.tsx\'', expected: ['./Button.tsx'] },
    { source: 'import styles from "./Panel.module.css"', expected: ['./Panel.module.css'] },
    {
      source:
        '// import Broken from \'./Broken.tsx\'\n/* import AlsoBroken from \'./AlsoBroken.tsx\' */\nimport Good from \'./Good.tsx\'',
      expected: ['./Good.tsx']
    },
    { source: 'const text = `import Fake from \'./Fake.tsx\'`; import Good from \'./Good.tsx\'', expected: ['./Good.tsx'] },
    { source: 'export { default as Button } from \'./Button.tsx\'', expected: ['./Button.tsx'] },
    { source: 'const load = () => import(\'./Lazy.tsx\')', expected: [] }
  ]

  for (const testCase of cases) {
    expect(collectModuleSpecifiers(testCase.source)).toStrictEqual(testCase.expected)
  }

  const attributedSource =
    `import UserReact from 'react' with { bundle: 'components' }\n` +
    `import JsonData from 'data.json' with { type: 'json' }\n` +
    `const load = () => import('lazy', { with: { bundle: 'documents' } })`
  expect(
    collectModuleRequests(attributedSource).map((request) => ({
      attributes: request.attributes,
      specifier: request.specifier
    }))
  ).toStrictEqual([
    { attributes: { bundle: 'components' }, specifier: 'react' },
    { attributes: { type: 'json' }, specifier: 'data.json' },
    { attributes: { bundle: 'documents' }, specifier: 'lazy' }
  ])
  expect(
    rewriteModuleRequests(
      attributedSource,
      (request) => (request.attributes.bundle !== undefined ? `blob:${request.specifier}` : null),
      { removeAttribute: 'bundle' }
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
  expect(rewriteDynamicImportExpressions('const load = () => import(\'lazy\')', () => '__liteWikiImport()')).toBe(
    'const load = () => __liteWikiImport()'
  )
  expect(
    rewriteModuleRequests(`import value from 'data' with { bundle: 'other' }`, () => 'blob:data', {
      removeAttribute: 'bundle'
    })
  ).toBe(
    // bundle 是运行时协议保留 key：任何值都随改写剥离，值的合法性由领域层校验。
    `import value from 'blob:data'`
  )
})
