import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { buildPluginPackage } from '../packages/plugin-cli/src/plugin-build.ts'
import { createPluginPackage, getPluginName, inspectPluginPackage } from '../packages/plugin-cli/src/plugin-package.ts'

const projectRoot = process.cwd()
const packageDirectory = path.join(projectRoot, 'plugins', '.plugin-cli-fixture')
const outputDirectory = path.join(projectRoot, 'dist', '.plugin-cli-fixture')

assert.equal(getPluginName('react'), 'react')
assert.equal(getPluginName('@acme/react'), 'react')

await fs.rm(packageDirectory, { recursive: true, force: true })
await fs.rm(outputDirectory, { recursive: true, force: true })

try {
  const created = await createPluginPackage({
    directory: packageDirectory,
    pluginId: '@acme/plugin-cli-fixture',
    shell: true,
  })
  assert.equal(created.plugin.id, '@acme/plugin-cli-fixture')
  assert.equal(created.sourceDirectory, 'plugins/.plugin-cli-fixture/src')
  const packageJson = JSON.parse(await fs.readFile(path.join(packageDirectory, 'package.json'), 'utf8')) as {
    devDependencies?: Record<string, string>
    liteWiki?: { kind?: unknown }
    scripts?: Record<string, string>
  }
  assert.equal(packageJson.liteWiki?.kind, 'plugin')
  assert.equal(packageJson.devDependencies?.['@lite-wiki/plugin-cli'], '^0.1.0')
  assert.equal(packageJson.scripts?.check, 'lite-wiki-plugin check .')
  assert.equal(packageJson.scripts?.build, 'lite-wiki-plugin build .')

  const inspection = await inspectPluginPackage(packageDirectory)
  assert.deepEqual(inspection.errors, [])
  assert.deepEqual(inspection.warnings, [])

  const build = await buildPluginPackage({
    outputDirectory,
    packageDirectory,
  })
  assert.equal(build.pluginId, '@acme/plugin-cli-fixture')
  assert.ok(build.fileCount >= 2)

  const manifest = JSON.parse(await fs.readFile(build.manifestFile, 'utf8')) as {
    entry: string
    files: readonly { path: string }[]
  }
  assert.equal(manifest.entry, 'lw://system/plugins/@acme/plugin-cli-fixture/index.js')
  assert.ok(manifest.files.some(({ path: resourcePath }) => resourcePath.endsWith('/index.js')))
  await fs.access(path.join(outputDirectory, 'system', 'plugins', '@acme', 'plugin-cli-fixture', 'layout.js'))

  console.log('插件脚手架测试通过。')
} finally {
  await fs.rm(packageDirectory, { recursive: true, force: true })
  await fs.rm(outputDirectory, { recursive: true, force: true })
}
