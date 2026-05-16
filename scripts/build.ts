import fs from 'node:fs/promises'
import path from 'node:path'
import {assertNoDuplicateVirtualPaths} from './lib/checks.ts'
import {buildCodeArtifacts} from './lib/code-artifacts.ts'
import {collectModuleEntries, collectPluginManifests, collectResourceFiles} from './lib/collect.ts'
import {buildHtml} from './lib/html.ts'
import {buildResourceComponents} from './lib/resources.ts'
import {createLiteWikiBuildPlugin} from './lib/rolldown-plugin.ts'
import {collectVendorEntries, createImportMapComponent, createVendorImportAliases, getVendorExternalSpecifiers, vendorChunkDirectory} from './lib/vendor.ts'

const rootDir = process.cwd()
const srcDir = path.join(rootDir, 'src')
const bootFile = path.join(rootDir, 'boot', 'boot.ts')
const distDir = path.join(rootDir, 'dist')
const outputFile = path.join(distDir, 'lite-wiki.html')

const resourceTypes = new Map<string, string>([
  ['.json', 'application/json'],
  ['.css', 'text/css'],
  ['.txt', 'text/plain']
])

const plugins = await collectPluginManifests(srcDir)
const vendorEntries = collectVendorEntries(plugins)
const importAliases = createVendorImportAliases(plugins)

const {moduleComponents, bootScript} = await buildCodeArtifacts({
  bootFile,
  chunkDirectory: '_chunks',
  distDir,
  entries: await collectModuleEntries(srcDir),
  external: getVendorExternalSpecifiers(plugins),
  plugins: [createLiteWikiBuildPlugin(srcDir)],
  rootDir
})
const {moduleComponents: vendorComponents} = await buildCodeArtifacts({
  chunkDirectory: vendorChunkDirectory,
  distDir,
  entries: vendorEntries,
  external: [],
  plugins: [createLiteWikiBuildPlugin(srcDir)],
  rootDir
})
const resourceComponents = await buildResourceComponents(await collectResourceFiles(srcDir, resourceTypes), srcDir, resourceTypes)
if (!bootScript) {
  throw new Error('无法生成 boot 脚本。')
}

const components = [
  ...moduleComponents,
  ...vendorComponents,
  ...resourceComponents,
  createImportMapComponent(importAliases, vendorComponents),
].sort((a, b) => a.path.localeCompare(b.path))

assertNoDuplicateVirtualPaths(components.map((component) => component.path))

await fs.mkdir(distDir, {recursive: true})
await fs.writeFile(outputFile, buildHtml(components, bootScript), 'utf8')

console.log(`生成完成: ${outputFile}`)
console.log(`组件数量: ${components.length}`)
console.log(`发现插件: ${plugins.map((p) => p.id).join(', ') || '(无)'}`)
