import { buildLiteWiki } from './lib/build-lite-wiki.ts'
import { availableFirstPartyPluginReferences } from './lib/first-party-plugin-catalog.ts'
import { getPluginDirectoryName } from './lib/plugin-build-definition.ts'
import { resolveFirstPartyPluginReferences } from './lib/plugin-selection.ts'

const { outputFileName, pluginNames, source, sourcePluginNames } = parseBuildOptions(process.argv.slice(2))
const pluginReferences = resolveFirstPartyPluginReferences(pluginNames)
const pluginDefinitions = pluginReferences.map(({ definition }) => definition)
const sourcePluginIds = source
  ? pluginDefinitions.map((plugin) => plugin.id)
  : resolveSourcePluginIds(sourcePluginNames, pluginReferences)
const result = await buildLiteWiki({
  outputFileName,
  pluginDefinitions,
  pluginReferences,
  ...(sourcePluginIds.length > 0 ? { sourcePlugins: sourcePluginIds } : {})
})

console.log(`生成完成: ${result.outputFile}`)
console.log(`插件组合: ${pluginDefinitions.map((plugin) => plugin.id).join(', ')}`)
console.log(`构建报告: ${result.reportFile}`)
console.log(`资源条目数量: ${result.resourceCount}`)
console.log(`HTML 大小: ${result.report.htmlBytes} bytes`)
console.log(`最大模块: ${result.report.largestModule.path} (${result.report.largestModule.bytes} bytes)`)
console.log(`Preview Worker: ${result.report.previewWorkerBytes} bytes`)
console.log(`预览运行时总和: ${result.report.previewRuntimeBytes} bytes`)

function parseBuildOptions(args: readonly string[]): {
  outputFileName?: string
  pluginNames?: string[]
  source?: boolean
  sourcePluginNames?: string[]
} {
  const normalizedArgs = args[0] === '--' ? args.slice(1) : args
  if (normalizedArgs.length === 0) return {}

  const names: string[] = []
  const sourceNames: string[] = []
  let pluginsSpecified = false
  let sourcePluginsSpecified = false
  let outputFileName: string | undefined
  let source = false
  let index: number

  const parseNameList = (argument: string, target: 'plugins' | 'source-plugins'): string[] => {
    if (argument === `--${target}`) {
      const value = normalizedArgs[index + 1]
      if (!value || value.startsWith('--')) throw new Error(`--${target} 后面必须提供插件名称。`)
      index += 1
      return value
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean)
    }
    return argument
      .slice(`--${target}=`.length)
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
  }

  for (index = 0; index < normalizedArgs.length; index += 1) {
    const argument = normalizedArgs[index]
    if (argument === '--plugins' || argument.startsWith('--plugins=')) {
      pluginsSpecified = true
      names.push(...parseNameList(argument, 'plugins'))
      continue
    }
    if (argument === '--source-plugins' || argument.startsWith('--source-plugins=')) {
      sourcePluginsSpecified = true
      sourceNames.push(...parseNameList(argument, 'source-plugins'))
      continue
    }
    if (argument === '--output') {
      const value = normalizedArgs[index + 1]
      if (!value || value.startsWith('--')) throw new Error('--output 后面必须提供 HTML 文件名。')
      if (outputFileName) throw new Error('--output 只能指定一次。')
      outputFileName = value
      index += 1
      continue
    }
    if (argument.startsWith('--output=')) {
      if (outputFileName) throw new Error('--output 只能指定一次。')
      outputFileName = argument.slice('--output='.length)
      if (outputFileName.trim() === '') throw new Error('--output 后面必须提供 HTML 文件名。')
      continue
    }
    if (argument === '--source') {
      source = true
      continue
    }
    throw new Error(
      `未知构建选项：${argument}。当前支持：--plugins <plugin-a,plugin-b>、--source-plugins <plugin-a,plugin-b>、--output <file.html>、--source`
    )
  }

  if (pluginsSpecified && names.length === 0) throw new Error('--plugins 后面必须至少提供一个插件名称。')
  if (sourcePluginsSpecified && sourceNames.length === 0)
    throw new Error('--source-plugins 后面必须至少提供一个插件名称。')
  if (source && sourcePluginsSpecified) throw new Error('--source 与 --source-plugins 不能同时使用。')

  return {
    ...(names.length > 0 ? { pluginNames: names } : {}),
    ...(outputFileName !== undefined ? { outputFileName } : {}),
    ...(source ? { source: true } : {}),
    ...(sourceNames.length > 0 ? { sourcePluginNames: sourceNames } : {})
  }
}

function resolveSourcePluginIds(
  names: readonly string[] | undefined,
  references: readonly { definition: { id: string }; sourceUrl: string }[]
): string[] {
  if (!names?.length) return []
  const byName = new Map<string, string>()
  for (const reference of availableFirstPartyPluginReferences) {
    byName.set(reference.definition.id, reference.definition.id)
    byName.set(getPluginDirectoryName(reference.sourceUrl), reference.definition.id)
  }
  const selected = new Set<string>()
  const enabledIds = new Set(references.map((item) => item.definition.id))
  for (const name of names) {
    const id = byName.get(name.trim())
    if (!id) throw new Error('未知插件：' + name)
    if (!enabledIds.has(id)) throw new Error(`源码模式指定了未选择的插件：${id}`)
    selected.add(id)
  }
  return [...selected]
}
