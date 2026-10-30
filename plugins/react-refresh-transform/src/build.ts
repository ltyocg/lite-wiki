import type { PluginBuildHook } from '@lite-wiki/plugin-cli'
import { instrumentReactRefresh } from './transform.ts'

export default {
  instrumentModule: instrumentReactRefresh,
} satisfies PluginBuildHook
