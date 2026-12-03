import { type ContentModuleCompileOptions, definePluginContentModules } from '@lite-wiki/core/content-modules'
import { runtimeApi } from '@lite-wiki/runtime'

export default definePluginContentModules((request) =>
  request.kind === 'compiler' && (request.contentType === 'text/jsx' || request.contentType === 'text/tsx')
    ? compile
    : null
)

/** 实体（组件本体）必须显式 default export；组件 previewSource 的格式校验由 Preview 底座执行。 */
function compile(source: string, options: ContentModuleCompileOptions): string {
  if (options.purpose === 'entity') {
    validateJsxModuleSource(source)
  }
  try {
    return runtimeApi.readRuntimeCompiler().transform(source, {
      filePath: options.purpose === 'preview' ? `${options.path}.preview` : options.path,
      jsxRuntime: 'automatic',
      production: true,
      transforms: options.contentType === 'text/tsx' ? ['typescript', 'jsx'] : ['jsx']
    })
  } catch (error) {
    throw createJsxTranspileError(error)
  }
}

function validateJsxModuleSource(source: string) {
  if (!/(^|[\n\r;])\s*export\s+default\b/.test(source)) {
    throw createJsxModuleError('JSX document must explicitly export a default component.', {
      translationHintKey: '@lite-wiki/react:jsxDefaultExportRequiredHint',
      translationKey: '@lite-wiki/react:jsxDefaultExportRequiredMessage',
      translationTitleKey: '@lite-wiki/react:jsxDefaultExportRequiredTitle'
    })
  }

  if (/(^|[\n\r;])\s*export\s+(?!default\b)/.test(source)) {
    throw createJsxModuleError('JSX document only supports import and export default.', {
      translationHintKey: '@lite-wiki/react:jsxDefaultExportRequiredHint',
      translationKey: '@lite-wiki/react:jsxNamedExportUnsupportedMessage',
      translationTitleKey: '@lite-wiki/react:jsxDefaultExportRequiredTitle'
    })
  }
}

function createJsxModuleError(
  message: string,
  translation: {
    translationHintKey?: string
    translationKey: string
    translationTitleKey?: string
  }
): Error {
  const error = new Error(message) as Error & {
    origin?: string
    reason?: string
    translationHintKey?: string
    translationKey?: string
    translationTitleKey?: string
  }
  error.origin = 'lite-wiki:jsx-module'
  error.reason = message
  Object.assign(error, translation)
  return error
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
