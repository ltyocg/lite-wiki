import { createRecordCatalog, RuntimeModuleLoader } from '@lite-wiki/runtime'
import { expect, test } from 'vitest'
import { createApplicationModuleLoader } from './module-loader.ts'

test('宿主只提供子作用域，关闭子作用域不会停止根 Loader', async () => {
  const catalog = createRecordCatalog([
    { id: '$:/root.js', content: { mimeType: 'application/javascript', data: 'exports.answer = 42' } }
  ])
  const root = new RuntimeModuleLoader(catalog, { runtimeCompiler: { transform: (source) => source } })
  try {
    const adapter = createApplicationModuleLoader(root)
    expect(Object.keys(adapter)).toEqual(['createScope'])
    expect('close' in adapter || 'update' in adapter || 'catalog' in adapter).toBe(false)
    const scope = adapter.createScope(createRecordCatalog([]))
    expect(Object.keys(scope)).toEqual(['import', 'close'])
    expect(await scope.import('$:/root.js')).toEqual({ answer: 42 })
    await scope.close()
    expect(await root.import('$:/root.js')).toEqual({ answer: 42 })
  } finally {
    await root.close()
  }
})
