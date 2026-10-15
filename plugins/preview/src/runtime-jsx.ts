import { getPreviewCompilerDependencies } from './preview-compiler-dependencies.ts'

const runtimeModuleFileName = 'lite-wiki-runtime-module.jsx'

export function transpileJsxModule(
  source: string,
  options?: {
    fileName?: string
    typescript?: boolean
  },
): string {
  try {
    return getPreviewCompilerDependencies().transformJsx(source, {
      fileName: options?.fileName ?? runtimeModuleFileName,
      typescript: options?.typescript,
    })
  } catch (error) {
    throw createJsxTranspileError(error)
  }
}

function createJsxTranspileError(cause: unknown): Error {
  const sucraseError = cause as {
    column?: number
    line?: number
    loc?: {
      column?: number
      line?: number
    }
    message?: string
  }
  const line =
    typeof sucraseError.loc?.line === 'number'
      ? sucraseError.loc.line
      : typeof sucraseError.line === 'number'
        ? sucraseError.line
        : undefined
  const column =
    typeof sucraseError.loc?.column === 'number'
      ? sucraseError.loc.column + 1
      : typeof sucraseError.column === 'number'
        ? sucraseError.column + 1
        : undefined
  const message = formatTransformErrorMessage(cause)
  const error = new Error(message) as Error & {
    column?: number
    line?: number
    origin?: string
    reason?: string
  }

  error.name = 'JsxTranspileError'
  error.reason = message
  error.origin = 'sucrase:jsx-runtime'
  error.line = line
  error.column = column

  return error
}

function formatTransformErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error)
  }

  return error.message.replace(/\s+\(\d+:\d+\)\s*$/, '').trim() || error.message
}
