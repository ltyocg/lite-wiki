import {parseResourceUri} from '../core/resources/resource-address.ts'

export const runtimeModulePath = 'lw://system/runtime/lite-wiki.js'
export const runtimeStateKeyDescription = 'lite-wiki.runtime-state'
export const openDocumentEventName = 'lite-wiki:open-document'

export interface LiteWikiComponent {
  path: string
  previewSource?: string
  title?: string
  type: string
  text: string
}

export interface LiteWikiFile {
  path: string
  type: string
  text: string
}

export type LiteWikiRuntime = {
  deleteFile(path: string): void
  openDocument(path: string): void
  listComponents(): LiteWikiComponent[]
  listFiles(prefix?: string): LiteWikiFile[]
  getComponent(path: string): LiteWikiComponent | null
  getFile(path: string): LiteWikiFile | null
  getText(path: string): string | null
  writeFile(file: LiteWikiFile): void
  watchFile(path: string, listener: () => void): () => void
  watchFiles(listener: () => void): () => void
}

export type LiteWikiRuntimeState = {
  components: LiteWikiComponent[]
  componentMap: Map<string, LiteWikiComponent>
  deleteFile(path: string): void
  fileMap: Map<string, LiteWikiFile>
  listFiles(prefix?: string): LiteWikiFile[]
  writeFile(file: LiteWikiFile): void
  watchFile(path: string, listener: () => void): () => void
  watchFiles(listener: () => void): () => void
}

export function createRuntimeApi(runtimeState: LiteWikiRuntimeState): LiteWikiRuntime {
  return {
    deleteFile(path) {
      runtimeState.deleteFile(path)
    },
    openDocument(path) {
      window.dispatchEvent(
        new CustomEvent<{ path: string }>(openDocumentEventName, {
          detail: { path },
        }),
      )
    },
    listComponents() {
      return [...runtimeState.components]
    },
    listFiles(prefix) {
      return runtimeState.listFiles(prefix)
    },
    getComponent(componentPath) {
      return runtimeState.componentMap.get(componentPath) ?? null
    },
    getFile(path) {
      return runtimeState.fileMap.get(path) ?? null
    },
    getText(path) {
      const component = runtimeState.componentMap.get(path)
      if (component) return component.text
      const file = runtimeState.fileMap.get(path)
      return file ? file.text : null
    },
    writeFile(file) {
      if (!isVariableResource(file.path)) {
        throw new Error(`当前只允许写入 lw://variable/ 下的文件：${file.path}`)
      }
      runtimeState.writeFile(file)
    },
    watchFile(path, listener) {
      return runtimeState.watchFile(path, listener)
    },
    watchFiles(listener) {
      return runtimeState.watchFiles(listener)
    },
  }
}

function isVariableResource(path: string): boolean {
  return parseResourceUri(path)?.kind === 'variable'
}
