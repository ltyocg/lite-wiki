import fs from 'node:fs/promises'
import path from 'node:path'
import {assertNoDuplicateVirtualPaths} from './lib/checks.ts'
import {buildCodeArtifacts} from './lib/code-artifacts.ts'
import {collectModuleEntries, collectResourceFiles} from './lib/collect.ts'
import {buildHtml} from './lib/html.ts'
import {buildResourceComponents} from './lib/resources.ts'
import {createLiteWikiBuildPlugin} from './lib/rolldown-plugin.ts'

const rootDir = process.cwd()
const srcDir = path.join(rootDir, 'src')
const bootFile = path.join(rootDir, 'boot', 'boot.ts')
const distDir = path.join(rootDir, 'dist')
const outputFile = path.join(distDir, 'lite-wiki.html')

const resourceTypes = new Map<string, string>([
  ['.json', 'application/json'],
  ['.css', 'text/css; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
])
const rolldownPlugins = [createLiteWikiBuildPlugin(srcDir)]

const moduleEntries = await collectModuleEntries(srcDir)
const { moduleComponents, bootScript } = await buildCodeArtifacts({
  bootFile,
  distDir,
  entries: moduleEntries,
  plugins: rolldownPlugins,
  rootDir,
})
const resourceComponents = await buildResourceComponents(await collectResourceFiles(srcDir, resourceTypes), srcDir, resourceTypes)
const components = [...moduleComponents, ...resourceComponents].sort((a, b) => a.path.localeCompare(b.path))

assertNoDuplicateVirtualPaths(components.map((component) => component.path))

await fs.mkdir(distDir, { recursive: true })
await fs.writeFile(outputFile, buildHtml(components, bootScript), 'utf8')

console.log(`生成完成: ${outputFile}`)
console.log(`组件数量: ${components.length}`)
