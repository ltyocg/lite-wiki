import { transpileJsxModule } from './jsx.ts'

/**
 * JSX/TSX 组件编译 handler。构建为 Preview Worker 可加载的自包含单文件模块；
 * 协议与 `@lite-wiki/preview` 的 `PreviewContentHandler` 结构兼容——协议类型不跨包
 * import（避免包循环），由 Preview Worker 加载时的形状校验和集成测试兜底。
 */

type ContentCompileOptions = {
  contentType: string
  path: string
  purpose: 'entity' | 'preview'
  title: string
}

/** 实体（组件本体）必须显式 default export；组件 previewSource 的格式校验由 Preview 底座执行。 */
export function compile(source: string, options: ContentCompileOptions): string {
  if (options.purpose === 'entity') {
    validateJsxModuleSource(source)
  }
  return transpileJsxModule(source, {
    fileName: options.purpose === 'preview' ? `${options.path}.preview` : options.path,
    typescript: options.contentType === 'text/tsx'
  })
}

function validateJsxModuleSource(source: string) {
  if (!hasDefaultExport(source)) {
    throw createJsxHandlerError('JSX document must explicitly export a default component.', {
      translationHintKey: '@lite-wiki/react:jsxDefaultExportRequiredHint',
      translationKey: '@lite-wiki/react:jsxDefaultExportRequiredMessage',
      translationTitleKey: '@lite-wiki/react:jsxDefaultExportRequiredTitle'
    })
  }

  if (hasUnsupportedNamedExport(source)) {
    throw createJsxHandlerError('JSX document only supports import and export default.', {
      translationHintKey: '@lite-wiki/react:jsxDefaultExportRequiredHint',
      translationKey: '@lite-wiki/react:jsxNamedExportUnsupportedMessage',
      translationTitleKey: '@lite-wiki/react:jsxDefaultExportRequiredTitle'
    })
  }
}

function hasDefaultExport(source: string): boolean {
  return /(^|[\n\r;])\s*export\s+default\b/.test(source)
}

function hasUnsupportedNamedExport(source: string): boolean {
  return /(^|[\n\r;])\s*export\s+(?!default\b)/.test(source)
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
