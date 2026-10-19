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

export function createRuntimeWorker(options: RuntimeWorkerOptions): RuntimeWorker | null {
  if (typeof Worker === 'undefined') return null

  const resourceUrls: string[] = []
  let worker: Worker | undefined
  let disposed = false

  try {
    const isFileProtocol = typeof location !== 'undefined' && location.protocol === 'file:'
    let workerSource = options.workerSource

    if (isFileProtocol) {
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
    worker = new Worker(workerUrl, { name: options.name, type: 'classic' })

    return {
      worker,
      dispose() {
        if (disposed) return
        disposed = true
        worker?.terminate()
        for (const resourceUrl of resourceUrls) URL.revokeObjectURL(resourceUrl)
      },
    }
  } catch (error) {
    worker?.terminate()
    for (const resourceUrl of resourceUrls) URL.revokeObjectURL(resourceUrl)
    throw error
  }
}

function createBlobUrl(source: string, mimeType: string): string {
  return URL.createObjectURL(new Blob([source], { type: mimeType }))
}
