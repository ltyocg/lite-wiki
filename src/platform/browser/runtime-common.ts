import {parseResourceUri} from '../../kernel/resources/resource-address.ts'
import {openDocumentEventName} from '../../kernel/runtime-protocol.ts'
import type {CompositeResourceStore, ResourceMetadata} from '../resources/resource-store.ts'

export const runtimeModulePath = 'lw://system/runtime/lite-wiki.js'
export const runtimeStateKeyDescription = 'lite-wiki.runtime-state'

export interface LiteWikiComponent {
  createdAt?: string
  path: string
  previewSource?: string
  title?: string
  type: string
  text: string
  updatedAt?: string
}

export interface LiteWikiFile {
  createdAt?: string
  path: string
  type: string
  text: string
  updatedAt?: string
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
  deleteFile(path: string): void
  listFiles(prefix?: string): LiteWikiFile[]
  resourceStore: CompositeResourceStore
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
      return runtimeState.resourceStore
        .list(prefix ? { prefix } : {})
        .map((metadata) => createRuntimeFile(runtimeState.resourceStore, metadata))
        .filter((file): file is LiteWikiFile => file !== null)
    },
    getComponent(componentPath) {
      return createRuntimeComponent(runtimeState.resourceStore, componentPath)
    },
    getFile(path) {
      return createRuntimeFileByPath(runtimeState.resourceStore, path)
    },
    getText(path) {
      const content = runtimeState.resourceStore.read(path)
      return content?.kind === 'text' ? content.text : null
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

function createRuntimeFileByPath(store: CompositeResourceStore, path: string): LiteWikiFile | null {
  const address = parseResourceUri(path)
  if (!address) return null
  const metadata = store.stat(address)
  return metadata ? createRuntimeFile(store, metadata) : null
}

function createRuntimeComponent(store: CompositeResourceStore, path: string): LiteWikiComponent | null {
  const file = createRuntimeFileByPath(store, path)
  if (!file) return null
  const metadata = store.stat(path)
  const title = metadata?.attributes.title
  const previewSource = metadata?.attributes.previewSource
  return {
    ...file,
    ...(typeof title === 'string' ? { title } : {}),
    ...(typeof previewSource === 'string' ? { previewSource } : {}),
  }
}

function createRuntimeFile(store: CompositeResourceStore, metadata: ResourceMetadata): LiteWikiFile | null {
  const content = store.read(metadata.address)
  if (!content || content.kind !== 'text') return null

  return {
    createdAt: metadata.createdAt,
    path: metadata.address.canonicalUri,
    text: content.text,
    type: content.mimeType,
    updatedAt: metadata.updatedAt,
  }
}
