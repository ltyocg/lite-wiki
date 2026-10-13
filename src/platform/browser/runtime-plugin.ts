import {type LiteWikiPlugin, PluginHost} from '../../kernel/index.ts'
import {createRuntimeApi, type LiteWikiRuntime, type LiteWikiRuntimeState} from './runtime-common.ts'

export const runtimeStateCapabilityId = 'lite-wiki.runtime-state'
export const runtimeApiContributionType = 'lite-wiki.runtime-api'
export const runtimeApiContributionId = 'default'
export const runtimeApiKeyDescription = 'lite-wiki.runtime-api'

export function createRuntimeApiPlugin(): LiteWikiPlugin {
  let runtimeApi: LiteWikiRuntime | null = null

  return {
    id: 'lite-wiki.runtime-api',
    version: '1.0.0',
    register(context) {
      const runtimeState = context.capabilities.get<LiteWikiRuntimeState>(runtimeStateCapabilityId)
      runtimeApi = createRuntimeApi(runtimeState)
      context.registerContribution(runtimeApiContributionType, runtimeApiContributionId, runtimeApi)
    },
    activate() {
      if (!runtimeApi) throw new Error('LiteWiki 运行时 API 尚未注册。')
      setRuntimeApi(runtimeApi)
    },
    deactivate() {
      clearRuntimeApi()
      runtimeApi = null
    },
  }
}

export function createRuntimePluginHost(runtimeState: LiteWikiRuntimeState): PluginHost {
  const host = new PluginHost({
    kernelVersion: '1.0.0',
    capabilities: {
      [runtimeStateCapabilityId]: runtimeState,
    },
  })
  host.register(createRuntimeApiPlugin())
  return host
}

export function getRuntimeApi(): LiteWikiRuntime {
  const runtimeApi = (globalThis as Record<PropertyKey, unknown>)[Symbol.for(runtimeApiKeyDescription)] as
    | LiteWikiRuntime
    | undefined
  if (!runtimeApi) throw new Error('未找到 LiteWiki 运行时 API。')
  return runtimeApi
}

function setRuntimeApi(runtimeApi: LiteWikiRuntime): void {
  ;(globalThis as Record<PropertyKey, unknown>)[Symbol.for(runtimeApiKeyDescription)] = runtimeApi
}

function clearRuntimeApi(): void {
  delete (globalThis as Record<PropertyKey, unknown>)[Symbol.for(runtimeApiKeyDescription)]
}
