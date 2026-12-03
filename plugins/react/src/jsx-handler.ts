import type { ContentModuleCompileOptions } from '@lite-wiki/core'
import { transpileJsxModule } from './jsx.ts'

/** 实体（组件本体）必须显式 default export；组件 previewSource 的格式校验由 Preview 底座执行。 */
export function compile(source: string, options: ContentModuleCompileOptions): string {
  if (options.purpose === 'entity') {
    validateJsxModuleSource(source)
  }
  return transpileJsxModule(source, {
    fileName: options.purpose === 'preview' ? `${options.path}.preview` : options.path,
    typescript: options.contentType === 'text/tsx'
  })
}

function validateJsxModuleSource(source: string) {
  if (!/(^|[\n\r;])\s*export\s+default\b/.test(source)) {
    throw createJsxHandlerError('JSX document must explicitly export a default component.', {
      translationHintKey: '@lite-wiki/react:jsxDefaultExportRequiredHint',
      translationKey: '@lite-wiki/react:jsxDefaultExportRequiredMessage',
      translationTitleKey: '@lite-wiki/react:jsxDefaultExportRequiredTitle'
    })
  }

  if (/(^|[\n\r;])\s*export\s+(?!default\b)/.test(source)) {
    throw createJsxHandlerError('JSX document only supports import and export default.', {
      translationHintKey: '@lite-wiki/react:jsxDefaultExportRequiredHint',
      translationKey: '@lite-wiki/react:jsxNamedExportUnsupportedMessage',
      translationTitleKey: '@lite-wiki/react:jsxDefaultExportRequiredTitle'
    })
  }
}

function createJsxHandlerError(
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
