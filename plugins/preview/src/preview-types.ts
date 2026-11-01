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

export type PreviewDiagnostic = {
  code?: string
  column?: number
  hint?: string
  line?: number
  message: string
  origin?: string
  reason?: string
  title?: string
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
