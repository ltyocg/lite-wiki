import { buildLiteWiki } from './lib/build-lite-wiki.ts'
import { resolveFirstPartyPluginReferences } from './lib/plugin-selection.ts'

const { outputFileName, pluginNames, source } = parseBuildOptions(process.argv.slice(2))
const pluginReferences = resolveFirstPartyPluginReferences(pluginNames)
const pluginDefinitions = pluginReferences.map(({ definition }) => definition)
const result = await buildLiteWiki({
  outputFileName,
  pluginDefinitions,
  pluginReferences,
  ...(source ? { sourcePlugins: pluginDefinitions.map((plugin) => plugin.id) } : {}),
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
} {
  const normalizedArgs = args[0] === '--' ? args.slice(1) : args
  if (normalizedArgs.length === 0) return {}

  const names: string[] = []
  let pluginsSpecified = false
  let outputFileName: string | undefined
  let source = false
  for (let index = 0; index < normalizedArgs.length; index += 1) {
    const argument = normalizedArgs[index]
    if (argument === '--plugins') {
      pluginsSpecified = true
      const value = normalizedArgs[index + 1]
      if (!value || value.startsWith('--')) throw new Error('--plugins 后面必须提供插件名称。')
      names.push(
        ...value
          .split(',')
          .map((name) => name.trim())
          .filter(Boolean),
      )
      index += 1
      continue
    }
    if (argument.startsWith('--plugins=')) {
      pluginsSpecified = true
      names.push(
        ...argument
          .slice('--plugins='.length)
          .split(',')
          .map((name) => name.trim())
          .filter(Boolean),
      )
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
      `未知构建选项：${argument}。当前支持：--plugins <plugin-a,plugin-b>、--output <file.html>、--source`,
    )
  }

  if (pluginsSpecified && names.length === 0) throw new Error('--plugins 后面必须至少提供一个插件名称。')

  return {
    ...(names.length > 0 ? { pluginNames: names } : {}),
    ...(outputFileName !== undefined ? { outputFileName } : {}),
    ...(source ? { source: true } : {}),
  }
}
