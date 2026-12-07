import { buildLiteWiki } from './lib/build-lite-wiki.ts'
import { parseBuildOptions, resolveSourcePluginIds } from './lib/build-options.ts'
import { resolveFirstPartyPlugins } from './lib/plugin-selection.ts'

const { outputFileName, pluginNames, source, sourcePluginNames } = parseBuildOptions(process.argv.slice(2))
const pluginPackages = resolveFirstPartyPlugins(pluginNames)
const pluginDefinitions = pluginPackages.map(({ manifest }) => manifest)
const sourcePluginIds = source
  ? pluginDefinitions.map((plugin) => plugin.id)
  : resolveSourcePluginIds(sourcePluginNames, pluginPackages)
const outputFile = await buildLiteWiki({
  outputFileName,
  pluginPackages,
  ...(sourcePluginIds.length > 0 ? { sourcePlugins: sourcePluginIds } : {})
})

console.log(`生成完成: ${outputFile}`)
console.log(`插件组合: ${pluginDefinitions.map((plugin) => plugin.id).join(', ')}`)
