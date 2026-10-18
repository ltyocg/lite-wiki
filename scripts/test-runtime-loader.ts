import { collectModuleRequests } from '@lite-wiki/core/module-requests'
import { createRecordCatalog, createRuntimeModuleLoader, type RuntimeResourceRecord } from '@lite-wiki/core/runtime'
import { readRuntimeCompiler, selectEffectiveRecords } from '@lite-wiki/runtime-bridge'
import assert from 'node:assert/strict'
import '../packages/core/src/platform/runtime-compiler.ts'

type TestBlob = {
  mimeType: string
  source: string
}

const originalBlob = globalThis.Blob
const originalCreateObjectUrl = URL.createObjectURL
const originalRevokeObjectUrl = URL.revokeObjectURL

Object.defineProperty(globalThis, 'Blob', {
  configurable: true,
  value: class {
    constructor(parts: BlobPart[], options?: BlobPropertyBag) {
      this.source = parts.map(String).join('')
      this.mimeType = options?.type ?? ''
    }

    mimeType: string
    source: string
  },
})
Object.defineProperty(URL, 'createObjectURL', {
  configurable: true,
  value(blob: TestBlob) {
    return `data:${blob.mimeType},${encodeURIComponent(blob.source)}`
  },
})
Object.defineProperty(URL, 'revokeObjectURL', {
  configurable: true,
  value() {},
})

try {
  const records: RuntimeResourceRecord[] = [
    createModuleRecord(
      '$:/core/entry.js',
      `import value from '$:/core/value.js'\nimport user from 'user-value' with { liteWiki: 'user-resource' }\nexport default value + user`,
      { kind: 'core', id: '@lite-wiki/core' },
    ),
    createModuleRecord('$:/core/value.js', 'export default 2', { kind: 'core', id: '@lite-wiki/core' }),
    createModuleRecord('user-value', 'export default 3', { kind: 'user' }, 'document'),
    createModuleRecord(
      '$:/core/json-consumer.js',
      `import value from '$:/data.json' with { type: 'json' }\nexport default value.value`,
      { kind: 'core', id: '@lite-wiki/core' },
    ),
    {
      id: '$:/data.json',
      content: { kind: 'text', mimeType: 'application/json', text: '{"value": 1}' },
      fields: {},
      origin: { kind: 'seed', id: 'test' },
      persistence: 'seed',
    },
    createModuleRecord('$:/core/dependency-consumer.js', `import value from 'dep'\nexport default value`, {
      kind: 'core',
      id: '@lite-wiki/core',
    }),
    createModuleRecord(
      '$:/core/runtime-loader-consumer.js',
      `import { collectModuleRequests } from '@lite-wiki/core/module-requests'\nexport default collectModuleRequests("import value from 'value'").length`,
      { kind: 'core', id: '@lite-wiki/core' },
    ),
    createModuleRecord(
      '$:/core/cycle-a.js',
      `import { valueB } from '$:/core/cycle-b.js'\nexport const valueA = 'A'\nexport const fromB = valueB`,
      { kind: 'core', id: '@lite-wiki/core' },
    ),
    createModuleRecord(
      '$:/core/cycle-b.js',
      `import { valueA } from '$:/core/cycle-a.js'\nexport const valueB = 'B'\nexport const fromA = valueA`,
      { kind: 'core', id: '@lite-wiki/core' },
    ),
    createModuleRecord(
      '$:/core/dynamic-expression.js',
      `export default (resourceName) => import(resourceName, { with: { liteWiki: 'user-resource' } })`,
      { kind: 'core', id: '@lite-wiki/core' },
    ),
    createModuleRecord(
      '$:/core/template-expression.js',
      'export default (resourceName) => import(`./${resourceName}.js`)',
      { kind: 'core', id: '@lite-wiki/core' },
    ),
    createModuleRecord('$:/core/lazy.js', 'export default 7', { kind: 'core', id: '@lite-wiki/core' }),
    createModuleRecord(
      '$:/core/minified-expression.js',
      'export default function () { return[1].find((value) => value) ?? null }',
      { kind: 'core', id: '@lite-wiki/core' },
    ),
    createModuleRecord('$:/core/import-method.js', 'export default (object) => object.import()', {
      kind: 'core',
      id: '@lite-wiki/core',
    }),
    createModuleRecord('$:/core/native-url-import.js', 'export default (url) => import(url)', {
      kind: 'core',
      id: '@lite-wiki/core',
    }),
  ]
  const loader = createRuntimeModuleLoader(createRecordCatalog(records), {
    externalModules: {
      '@lite-wiki/core/module-requests': { collectModuleRequests },
      dep: { default: 4 },
    },
    runtimeCompiler: readRuntimeCompiler(),
  })

  const effectiveRecords = selectEffectiveRecords([
    createModuleRecord('$:/core/effective.js', 'seed', { kind: 'core', id: '@lite-wiki/core' }),
    createModuleRecord('$:/core/effective.js', 'document', { kind: 'user' }, 'document'),
  ])
  assert.equal(effectiveRecords[0]?.content.text, 'document')

  const entry = await loader.import('$:/core/entry.js')
  assert.equal(entry.default, 5)

  const json = await loader.import('$:/core/json-consumer.js')
  assert.equal(json.default, 1)

  const dependency = await loader.import('$:/core/dependency-consumer.js')
  assert.equal(dependency.default, 4)

  const runtimeLoaderConsumer = await loader.import('$:/core/runtime-loader-consumer.js')
  assert.equal(runtimeLoaderConsumer.default, 1)

  const cycleA = await loader.import('$:/core/cycle-a.js')
  const cycleB = await loader.import('$:/core/cycle-b.js')
  assert.equal(cycleA.valueA, 'A')
  assert.equal(cycleA.fromB, 'B')
  assert.equal(cycleB.valueB, 'B')
  assert.equal(cycleB.fromA, undefined)

  const dynamicExpression = await loader.import('$:/core/dynamic-expression.js')
  const dynamicResult = await (dynamicExpression.default as (resourceId: string) => Promise<{ default: number }>)(
    'user-value',
  )
  assert.equal(dynamicResult.default, 3)

  const templateExpression = await loader.import('$:/core/template-expression.js')
  const templateResult = await (templateExpression.default as (resourceId: string) => Promise<{ default: number }>)(
    'lazy',
  )
  assert.equal(templateResult.default, 7)

  const minifiedExpression = await loader.import('$:/core/minified-expression.js')
  assert.equal((minifiedExpression.default as () => number)(), 1)

  const method = await loader.import('$:/core/import-method.js')
  assert.equal((method.default as (object: { import: () => number }) => number)({ import: () => 3 }), 3)

  const nativeUrlImport = await loader.import('$:/core/native-url-import.js')
  const nativeUrlResult = await (nativeUrlImport.default as (url: string) => Promise<{ default: number }>)(
    'data:text/javascript,export default 9',
  )
  assert.equal(nativeUrlResult.default, 9)

  assert.equal(await readResourceUrl(loader.createResourceUrl('$:/data.json')), '{"value": 1}')
  loader.dispose()
} finally {
  Object.defineProperty(globalThis, 'Blob', { configurable: true, value: originalBlob })
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreateObjectUrl })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevokeObjectUrl })
}

console.log('LiteWiki Module Runtime 的编译、缓存、循环引用、动态导入和 dependency 适配测试通过。')

function createModuleRecord(
  id: string,
  text: string,
  origin: RuntimeResourceRecord['origin'],
  persistence: RuntimeResourceRecord['persistence'] = 'seed',
  fields: RuntimeResourceRecord['fields'] = {},
): RuntimeResourceRecord {
  return {
    id,
    content: { kind: 'text', mimeType: 'application/javascript', text },
    fields,
    origin,
    persistence,
  }
}

async function readResourceUrl(url: string): Promise<string> {
  return await (await fetch(url)).text()
}
