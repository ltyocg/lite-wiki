import type { RuntimeModuleWorkerInitializeMessage } from '@lite-wiki/runtime'
import type { LiteWikiEntityContentType } from '@lite-wiki/wiki-domain/helpers'

export type PreviewCompileEntity = {
  contentType: LiteWikiEntityContentType
  kind: 'component' | 'document'
  path: string
  previewSource?: string
  source: string
  title: string
}

export type PreviewCompileResource = {
  moduleAlias?: string
  path: string
  text: string
  type: string
}

export type PreviewDiagnosticValues = Record<string, string | number>

/** 抛错点声明的翻译信息；key 由文案归属插件自己提供，显示侧直接使用。 */
export type PreviewErrorTranslation = {
  translationHintKey?: string
  translationKey: string
  translationTitleKey?: string
  values?: PreviewDiagnosticValues
}

export type PreviewDiagnostic = {
  column?: number
  hint?: string
  line?: number
  message: string
  origin?: string
  reason?: string
  title?: string
  /** 文案归属插件声明的完整 locale key；显示侧直接使用，不跨包查表。 */
  translationKey?: string
  translationHintKey?: string
  translationTitleKey?: string
  /** 供显示侧插值翻译的动态值（路径、导入说明符等）。 */
  values?: PreviewDiagnosticValues
}

export type PreviewModuleDependency = {
  bundle: 'components' | 'documents'
  path: string
}

export type CompiledPreviewModule = {
  cacheKey: string
  dependencies: PreviewModuleDependency[]
  path: string
  source: string
}

export type CompiledPreviewResource = {
  cacheKey: string
  path: string
  source: string
}

export type PreviewCompileResult = {
  cache: {
    hits: number
    misses: number
  }
  components: Record<string, CompiledPreviewModule>
  current: CompiledPreviewModule
  diagnostics: PreviewDiagnostic[]
  documents: Record<string, CompiledPreviewModule>
  previewSource: string | null
  styles: Record<string, CompiledPreviewResource>
}

export type PreviewCompileRequest = {
  components: PreviewCompileEntity[]
  currentEntity: PreviewCompileEntity
  documents: PreviewCompileEntity[]
  modules: PreviewCompileResource[]
  styles: PreviewCompileResource[]
}

export type PreviewWorkerRequest =
  | RuntimeModuleWorkerInitializeMessage
  | {
      request: PreviewCompileRequest
      requestId: number
      type: 'compile'
    }
  | {
      requestId: number
      type: 'cancel'
    }
  | {
      paths: string[]
      type: 'invalidate'
    }

export type PreviewWorkerResponse =
  | {
      requestId: number
      result: PreviewCompileResult
      type: 'compiled'
    }
  | {
      diagnostic: PreviewDiagnostic
      requestId: number
      type: 'failed'
    }

export const previewCompilerVersion = 'preview-compiler-v1'
