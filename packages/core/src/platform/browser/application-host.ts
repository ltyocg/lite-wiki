import { type ApplicationResourceExporter, applicationResourceExporterCapability } from '../../application/index.ts'
import type { ApplicationManifest, ApplicationShellContribution } from '../../kernel/application-types.ts'
import { localizationCapability, resourceStoreCapability } from '../../kernel/application.ts'
import { PluginHost } from '../../kernel/plugin-host.ts'
import type { LiteWikiPlugin } from '../../kernel/plugin-types.ts'
import { bindCapability } from '../../kernel/plugin-types.ts'
import { sharedObjectRegistryCapability } from '../../kernel/shared-objects.ts'
import i18n from '../localization/i18n.ts'
import { HtmlApplicationStatePersistence } from '../persistence/resource-adapters.ts'
import { saveApplicationHtml } from '../persistence/save-html.ts'
import { getApplicationRuntimeContext } from './application-runtime-context.ts'

export type ApplicationRuntime = {
  host: PluginHost
  manifest: ApplicationManifest
}

type PluginModule = {
  default?: LiteWikiPlugin
}

type ShellModule = {
  default?: ApplicationShellContribution['mount']
}

export async function startApplication(container: unknown = document.body): Promise<ApplicationRuntime> {
  const { manifest, resourceStore, sharedObjects } = getApplicationRuntimeContext()
  const htmlPersistence = new HtmlApplicationStatePersistence(resourceStore)
  htmlPersistence.start()

  const host = new PluginHost({
    capabilities: [
      bindCapability(localizationCapability, i18n),
      bindCapability(resourceStoreCapability, resourceStore),
      bindCapability(sharedObjectRegistryCapability, sharedObjects),
      bindCapability(applicationResourceExporterCapability, createApplicationResourceExporter(htmlPersistence)),
    ],
  })

  for (const pluginManifest of manifest.plugins) {
    const pluginModule = (await import(pluginManifest.entry)) as PluginModule
    const plugin = pluginModule.default
    if (!plugin) throw new Error(`插件入口没有导出默认插件：${pluginManifest.entry}`)
    host.register(plugin, pluginManifest)
  }
  await host.start()

  const shellModule = (await import(manifest.shell.entry)) as ShellModule
  if (typeof shellModule.default !== 'function') {
    throw new Error(`应用 Shell 必须提供默认导出：${manifest.shell.entry}`)
  }
  await shellModule.default({ container, host })

  return { host, manifest }
}

function createApplicationResourceExporter(
  htmlPersistence: HtmlApplicationStatePersistence,
): ApplicationResourceExporter {
  return {
    saveHtml(options) {
      saveApplicationHtml({
        createDocument: (title) => htmlPersistence.createHtmlDocument(title),
        title: options.title,
      })
    },
  }
}
