import { expect, test } from 'vitest'
import { createPluginManifest } from '../../../../scripts/lib/plugin-fixtures.ts'
import { assertPluginManifest } from './manifest.ts'

test('Plugin Manifest importResolvers 结构校验', () => {
  expect(() => assertPluginManifest(createPluginManifest('plugin-a', { importResolvers: ['documents'] }))).not.toThrow()
  expect(() => assertPluginManifest(createPluginManifest('plugin-a', { importResolvers: [] }))).not.toThrow()
  expect(() =>
    assertPluginManifest(
      createPluginManifest('plugin-a', { importResolvers: 'documents' as unknown as readonly string[] })
    )
  ).toThrow(/Plugin Manifest importResolvers must be an array/)
  expect(() => assertPluginManifest(createPluginManifest('plugin-a', { importResolvers: [''] }))).toThrow(
    /Invalid Plugin Manifest import resolver/
  )
  expect(() =>
    assertPluginManifest(createPluginManifest('plugin-a', { importResolvers: [123 as unknown as string] }))
  ).toThrow(/Invalid Plugin Manifest import resolver/)
  expect(() =>
    assertPluginManifest(createPluginManifest('plugin-a', { importResolvers: ['documents', 'documents'] }))
  ).toThrow(/Duplicate Plugin Manifest import resolver/)
})
