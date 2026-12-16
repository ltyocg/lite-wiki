import { buildLiteWiki } from './lib/build-lite-wiki.ts'
import { parseBuildOptions, resolveSourcePluginIds } from './lib/build-options.ts'
import { resolveFirstPartyPlugins } from './lib/plugin-selection.ts'

const { outputFileName, pluginNames, source, sourcePluginNames } = parseBuildOptions(process.argv.slice(2))
const pluginPackages = resolveFirstPartyPlugins(pluginNames)
const pluginDefinitions = pluginPackages.map(({ manifest }) => manifest)
const sourcePluginIds = source
  ? pluginDefinitions.map((plugin) => plugin.id)
  : resolveSourcePluginIds(sourcePluginNames, pluginPackages)
// 口令只从环境变量读取：命令行参数会留在 shell 历史和进程列表中。
const password = process.env.LITE_WIKI_PASSWORD || undefined
const outputFile = await buildLiteWiki({
  outputFileName,
  pluginPackages,
  ...(password ? { password } : {}),
  ...(sourcePluginIds.length > 0 ? { sourcePlugins: sourcePluginIds } : {})
})

console.log(`生成完成: ${outputFile}`)
console.log(`插件组合: ${pluginDefinitions.map((plugin) => plugin.id).join(', ')}`)
