export const runtimeModulePath = '@runtime/lite-wiki.js'
export const runtimePackageSpecifier = '#lite-wiki/runtime'
export const runtimeStateKeyDescription = 'lite-wiki.runtime-state'

export interface LiteWikiComponent {
  path: string
  type: string
  text: string
}

export type LiteWikiRuntime = {
  listComponents(): LiteWikiComponent[]
  getComponent(path: string): LiteWikiComponent | null
  getText(path: string): string | null
}

export type LiteWikiRuntimeState = {
  components: LiteWikiComponent[]
  componentMap: Map<string, LiteWikiComponent>
}

export function createRuntimeApi(runtimeState: LiteWikiRuntimeState): LiteWikiRuntime {
  return {
    listComponents() {
      return [...runtimeState.components]
    },
    getComponent(componentPath) {
      return runtimeState.componentMap.get(componentPath) ?? null
    },
    getText(componentPath) {
      const component = runtimeState.componentMap.get(componentPath)
      return component ? component.text : null
    },
  }
}
