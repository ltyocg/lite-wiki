import { planPluginActivation, type PluginManifest } from '../kernel/plugin-manifest.ts'

export interface ApplicationUIChoice {
  pluginId: string
  entry: string
  unavailableReason?: string
}

/** 选择一个主界面时，只禁用其余主界面插件，非主界面插件的启用状态不变。 */
export function planApplicationUIChoices(plugins: readonly PluginManifest[]): readonly ApplicationUIChoice[] {
  const candidates = plugins.flatMap(({ id, ui }) => (ui === undefined ? [] : [{ pluginId: id, entry: ui }]))
  if (candidates.length === 0) throw new Error('Expected at least one enabled Application UI.')
  if (candidates.length === 1) return candidates

  const choices = candidates.map((candidate): ApplicationUIChoice => {
    try {
      planPluginActivation(plugins.filter(({ id, ui }) => ui === undefined || id === candidate.pluginId))
      return candidate
    } catch (error) {
      return { ...candidate, unavailableReason: error instanceof Error ? error.message : String(error) }
    }
  })
  if (choices.every(({ unavailableReason }) => unavailableReason !== undefined)) {
    throw new Error(
      'No Application UI can be enabled on its own:\n' +
        choices.map(({ pluginId, unavailableReason }) => `${pluginId}: ${unavailableReason}`).join('\n')
    )
  }
  return choices
}
