import fs from 'node:fs/promises'
import path from 'node:path'
import {assertNoDuplicateVirtualPaths} from './lib/checks.ts'
import {buildCodeArtifacts} from './lib/code-artifacts.ts'
import {collectModuleEntries, collectResourceFiles} from './lib/collect.ts'
import {collectDependencyBuildPlan} from './lib/dependencies.ts'
import {buildHtml} from './lib/html.ts'
import {toDependencyPath, toRuntimePath} from './lib/paths.ts'
import {createReactCompilerPlugin} from './lib/react-compiler-plugin.ts'
import {buildResourceComponents} from './lib/resources.ts'
import {createLiteWikiBuildPlugin} from './lib/rolldown-plugin.ts'
import type {LiteWikiComponent} from './lib/types.ts'

const rootDir = process.cwd()
const srcDir = path.join(rootDir, 'src')
const bootFile = path.join(rootDir, 'boot', 'boot.ts')
const runtimeModuleFile = path.join(rootDir, 'boot', 'runtime-module.ts')
const distDir = path.join(rootDir, 'dist')
const outputFile = path.join(distDir, 'lite-wiki.html')

const resourceTypes = new Map<string, string>([
  ['.json', 'application/json'],
  ['.css', 'text/css'],
  ['.txt', 'text/plain']
])
const moduleEntries = await collectModuleEntries(srcDir)
const dependencyBuildPlan = await collectDependencyBuildPlan(
  moduleEntries,
  rootDir,
  {
    additionalSpecifiers: ['react/compiler-runtime'],
    jsxImportSource: 'react',
  },
)

const {moduleComponents, bootScript} = await buildCodeArtifacts({
  bootFile,
  chunkDirectory: '_chunks',
  distDir,
  entries: moduleEntries,
  external: dependencyBuildPlan.specifiers,
  plugins: [
    createReactCompilerPlugin(srcDir),
    createLiteWikiBuildPlugin(srcDir),
  ],
  rootDir
})
const {moduleComponents: dependencyModules} = await buildCodeArtifacts({
  chunkDirectory: 'vendor-chunks',
  distDir,
  entries: dependencyBuildPlan.entries,
  external: [],
  pathMapper: toDependencyPath,
  plugins: [createLiteWikiBuildPlugin(srcDir, toDependencyPath)],
  rootDir
})
const {moduleComponents: runtimeModules} = await buildCodeArtifacts({
  chunkDirectory: 'chunks',
  distDir,
  entries: [{absolutePath: runtimeModuleFile, name: 'lite-wiki'}],
  external: [],
  pathMapper: toRuntimePath,
  plugins: [createLiteWikiBuildPlugin(srcDir, toRuntimePath)],
  rootDir
})
const resourceComponents = await buildResourceComponents(await collectResourceFiles(srcDir, resourceTypes), srcDir, resourceTypes)
if (!bootScript) {
  throw new Error('无法生成 boot 脚本。')
}

const components = [
  ...(moduleComponents as LiteWikiComponent[]),
  ...resourceComponents,
].sort((a, b) => a.path.localeCompare(b.path))
const dependencyStore = {
  modules: [
    ...(runtimeModules as LiteWikiComponent[]),
    ...(dependencyModules as LiteWikiComponent[]),
  ],
  ...(Object.keys(dependencyBuildPlan.imports).length > 0
    ? {importMap: {imports: dependencyBuildPlan.imports}}
    : {}),
}

assertNoDuplicateVirtualPaths([
  ...components.map((component) => component.path),
  ...dependencyStore.modules.map((module) => module.path),
])

await fs.mkdir(distDir, {recursive: true})
await fs.writeFile(outputFile, buildHtml(components, dependencyStore, bootScript), 'utf8')

console.log(`生成完成: ${outputFile}`)
console.log(`组件数量: ${components.length}`)
