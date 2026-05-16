import type {LiteWikiPluginManifest, LiteWikiPluginModule} from '#lite-wiki'
import pluginManifest from '$:/plugins/demo-clock/plugin.json' with {type: 'json'}

const manifest = pluginManifest as LiteWikiPluginManifest

const DemoClockPlugin: LiteWikiPluginModule = {
  activate(context) {
    const readmeText = context.wiki.getText('$:/plugins/demo-clock/readme.txt') ?? ''
    context.log.info(`${manifest.name} v${manifest.version} activated`)
    context.log.info(readmeText.trim())
  },
}

export const plugin = DemoClockPlugin
export default DemoClockPlugin
