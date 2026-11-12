/** 模块 Worker 协议：主线程创建与原子初始化、Worker 侧就绪状态管理。 */
import {
  createRecordCatalog,
  createRuntimeModuleLoader,
  type ModuleResource,
  type RuntimeModuleLoader
} from '@lite-wiki/runtime'

export type RuntimeWorkerBootstrapScript = {
  mimeType?: string
  source: string
}

export type RuntimeWorkerOptions = {
  /** 在 Worker 入口执行前，按声明顺序同步加载的启动脚本。 */
  bootstrapScripts?: readonly RuntimeWorkerBootstrapScript[]
  name: string
  workerSource: string
}

export type RuntimeWorker = {
  dispose(): void
  worker: Worker
}

export function createRuntimeWorker(options: RuntimeWorkerOptions): RuntimeWorker {
  const resourceUrls: string[] = []
  let disposed = false

  try {
    let workerSource = options.workerSource
    // file: 页面里 Worker 无法加载额外的 blob URL（会被当作跨源请求拦截），bootstrap 源码只能整体内联。
    if (location.protocol === 'file:') {
      workerSource = (options.bootstrapScripts ?? []).map((script) => script.source).join('\n') + '\n' + workerSource
    } else {
      const bootstrapUrls: string[] = []
      for (const script of options.bootstrapScripts ?? []) {
        const url = createBlobUrl(script.source, script.mimeType ?? 'application/javascript')
        resourceUrls.push(url)
        bootstrapUrls.push(url)
      }
      if (bootstrapUrls.length > 0)
        workerSource = `importScripts(${bootstrapUrls.map((url) => JSON.stringify(url)).join(',')});\n${workerSource}`
    }

    const workerUrl = createBlobUrl(workerSource, 'application/javascript')
    resourceUrls.push(workerUrl)
    const worker = new Worker(workerUrl, { name: options.name, type: 'classic' })

    return {
      worker,
      dispose() {
        if (disposed) return
        disposed = true
        worker.terminate()
        for (const resourceUrl of resourceUrls) URL.revokeObjectURL(resourceUrl)
      }
    }
  } catch (error) {
    for (const resourceUrl of resourceUrls) URL.revokeObjectURL(resourceUrl)
    throw error
  }
}

function createBlobUrl(source: string, mimeType: string): string {
  return URL.createObjectURL(new Blob([source], { type: mimeType }))
}

/** 主线程随 Worker 启动下发的模块目录；Worker 据此构建资源目录和模块加载器。 */
export type RuntimeModuleWorkerInitialization = {
  moduleAliases?: Readonly<Record<string, string>>
  records: readonly ModuleResource[]
}

export type RuntimeModuleWorkerInitializeMessage = RuntimeModuleWorkerInitialization & {
  type: 'initialize'
}

/** 主线程使用：创建模块 Worker 并在入口执行前原子地下发初始化消息，失败时清理已创建的 Worker。 */
export function createRuntimeModuleWorker(options: {
  bootstrapScripts?: readonly RuntimeWorkerBootstrapScript[]
  initialization: RuntimeModuleWorkerInitialization
  name: string
  workerSource: string
}): RuntimeWorker {
  const runtimeWorker = createRuntimeWorker(options)
  try {
    runtimeWorker.worker.postMessage({
      ...options.initialization,
      type: 'initialize'
    } satisfies RuntimeModuleWorkerInitializeMessage)
  } catch (error) {
    runtimeWorker.dispose()
    throw error
  }
  return runtimeWorker
}

/** Worker 侧使用：接收初始化消息并管理模块加载器的就绪状态。 */
export class ModuleReadiness {
  #ready: Promise<void> | null = null
  #failure: unknown = null

  /** 立即发起初始化（不等待完成，幂等）：构建目录和加载器后执行一次 setup；失败记录错误，不向外抛。 */
  startInitialization(
    initialization: RuntimeModuleWorkerInitialization,
    setup: (loader: RuntimeModuleLoader) => Promise<void> | void
  ): void {
    if (this.#ready) return
    this.#ready = (async () => {
      try {
        await setup(
          createRuntimeModuleLoader(createRecordCatalog(initialization.records, initialization.moduleAliases))
        )
      } catch (error) {
        this.#failure = error
      }
    })()
  }

  /** 未初始化时抛错；初始化失败时重复抛出记录的错误。 */
  async requireInitialized() {
    if (!this.#ready) throw new Error('Module runtime not initialized')
    await this.#ready
    if (this.#failure) throw this.#failure
  }
}
