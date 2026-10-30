import {
  defineSharedObjectKey,
  getOrCreateGlobalSharedObjectRegistry,
  iterateModuleRequests,
  runtimeApi,
  type RuntimeCompiler,
  type RuntimeModuleLoader,
  runtimeGlobalSymbolDescription,
  type RuntimeModuleInstrumentation,
} from '@lite-wiki/runtime'
import * as refresh from 'react-refresh/runtime'
import { instrumentReactRefresh } from './transform.ts'

const refreshKey = defineSharedObjectKey<ReactRefreshService>('lite-wiki.react-refresh')
const activeRefreshKey = defineSharedObjectKey<ReactRefreshService>('lite-wiki.react-refresh-active')

type ReactRefreshContext = {
  register(type: unknown, name: string): void
  signature(): (type?: unknown, key?: string, forceReset?: boolean, customHooks?: () => unknown[]) => unknown
}

export interface ReactRefreshService {
  runtime: typeof refresh

  createContext(id: string): ReactRefreshContext

  instrument(source: string, id: string): string

  register(type: unknown, id: string): void

  perform(): void
}

/** 刷新注册表属于整个 Loader 生命周期，插件宿主重建时继续使用同一组件身份。 */
export function installReactRefresh(
  signal: AbortSignal,
  dependencies: { loader: RuntimeModuleLoader; compiler: RuntimeCompiler },
): ReactRefreshService {
  signal.throwIfAborted()
  const { loader, compiler } = dependencies
  const registry = getOrCreateGlobalSharedObjectRegistry()
  const existing = registry.get(refreshKey)
  if (existing?.runtime !== refresh) refresh.injectIntoGlobalHook(globalThis as unknown as Window)
  const service: ReactRefreshService = {
    runtime: refresh,
    createContext(id) {
      return {
        register: (type, name) => refresh.register(type, `${id} ${name}`),
        signature: () => {
          const signature = refresh.createSignatureFunctionForTransform()
          return (type, key, forceReset, customHooks) => {
            if (key === undefined) return signature()
            return signature(type, key, forceReset, customHooks as (() => Array<() => unknown>) | undefined)
          }
        }
      }
    },
    instrument(source, id) {
      const transformed = instrumentReactRefresh(source, compiler.parse(source, { jsx: true, typescript: true }))
      return `const { register: $RefreshReg$, signature: $RefreshSig$ } = globalThis[Symbol.for(${JSON.stringify(runtimeGlobalSymbolDescription)})].getGlobalSharedObjectRegistry().require('lite-wiki.react-refresh').createContext(${JSON.stringify(id)});\n${transformed}`
    },
    register(type, id) {
      refresh.register(type, id)
    },
    perform() {
      refresh.performReactRefresh()
    }
  }
  const instrumentation: RuntimeModuleInstrumentation = {
    transform(source, id) {
      return id.startsWith('$:/dependencies/') ? source : service.instrument(source, id)
    },
    evaluated(id, exports) {
      if (id.startsWith('$:/dependencies/')) return false
      const values = Object.entries(exports).filter(([name]) => name !== '__esModule')
      for (const [name, value] of values) {
        if (refresh.isLikelyComponentType(value)) refresh.register(value, `${id} export:${name}`)
      }
      const catalog = loader.catalog
      const source = catalog.read(id)
      const jsx = source?.content.mimeType === 'text/tsx' || source?.content.mimeType === 'text/jsx'
      const reactIds = new Set(
        ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime']
          .map((specifier) => catalog.resolve(specifier)?.id)
          .filter((id): id is string => id !== undefined)
      )
      const usesReact =
        source !== null &&
        [...iterateModuleRequests(source.content.data)].some(
          (request) => reactIds.has(request.specifier) || reactIds.has(catalog.resolve(request.specifier)?.id ?? ''),
        )
      return (
        (jsx || usesReact) && values.length > 0 && values.every(([, value]) => refresh.isLikelyComponentType(value))
      )
    },
    afterUpdate: service.perform,
  }
  registry.set(refreshKey, service)
  registry.set(activeRefreshKey, service)
  loader.setModuleInstrumentation(instrumentation, { signal })
  signal.addEventListener('abort', () => registry.delete(activeRefreshKey, service), { once: true })
  return service
}

let moduleRuntime: ReactRefreshService | undefined
let moduleController: AbortController | undefined
let moduleLoader: RuntimeModuleLoader | undefined

export function getReactRefresh(): ReactRefreshService {
  const loader = runtimeApi.readRuntimeLoader()
  if (!moduleRuntime || moduleLoader !== loader) {
    disposeReactRefresh()
    moduleController = new AbortController()
    moduleLoader = loader
    moduleRuntime = installReactRefresh(moduleController.signal, { loader, compiler: runtimeApi.readRuntimeCompiler() })
  }
  return moduleRuntime
}

export function disposeReactRefresh(): void {
  moduleController?.abort()
  moduleController = undefined
  moduleLoader = undefined
  moduleRuntime = undefined
}

import.meta.hot?.dispose(disposeReactRefresh)
