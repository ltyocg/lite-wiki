export type RuntimeWorkerBootstrapScript = {
  mimeType?: string
  placeholder: string
  source: string
}

export type RuntimeWorkerOptions = {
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
      for (const script of options.bootstrapScripts ?? []) {
        workerSource = workerSource.replaceAll(script.placeholder, '')
      }
      workerSource = (options.bootstrapScripts ?? []).map((script) => script.source).join('\n') + '\n' + workerSource
    } else {
      for (const script of options.bootstrapScripts ?? []) {
        const url = createBlobUrl(script.source, script.mimeType ?? 'application/javascript')
        resourceUrls.push(url)
        workerSource = workerSource.replaceAll(script.placeholder, url)
      }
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
      },
    }
  } catch (error) {
    for (const resourceUrl of resourceUrls) URL.revokeObjectURL(resourceUrl)
    throw error
  }
}

function createBlobUrl(source: string, mimeType: string): string {
  return URL.createObjectURL(new Blob([source], { type: mimeType }))
}
