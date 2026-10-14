import type { ReactNode } from 'react'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { parseResourceUri } from '../../kernel/resources/resource-address.ts'
import type { ResourceStore } from '../../kernel/resources/resource-types.ts'
import {
  collectModuleSpecifiers,
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath,
  rewriteModuleSpecifiers,
} from '../wiki-domain/component-imports.ts'
import type {
  LiteWikiDocumentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '../wiki-domain/types.ts'
import type { LiteWikiComponentPath, LiteWikiDocumentPath } from '../wiki-domain/wiki-paths.ts'
import { createPreviewEngine } from './preview-engine.ts'
import type { PreviewCompileEntity } from './preview-types.ts'

const previewModuleRegistryKeyDescription = 'lite-wiki.preview-module-registry'

export type PreviewDocument = {
  contentType: LiteWikiDocumentContentType
  kind: 'document'
  path: LiteWikiDocumentPath
  source: string
  title: string
}

export type PreviewComponent = Pick<
  LiteWikiUserComponentEntity,
  'contentType' | 'id' | 'kind' | 'path' | 'previewSource' | 'source' | 'title'
>
export type PreviewEntity = PreviewDocument | PreviewComponent
export type PreviewStyle = Pick<LiteWikiUserStyleEntity, 'contentType' | 'path' | 'source' | 'title'>

type DocumentRuntimeModule = {
  default?: unknown
  [key: string]: unknown
}

type PreviewEntityModuleProps = {
  components?: Record<string, unknown>
}

type ComponentPreviewDefinition = {
  props: Record<string, unknown>
}

type ResolvedComponentPreview =
  | {
      mode: 'fallback'
      notice: ComponentPreviewNotice
    }
  | {
      mode: 'props'
      notice: null
      props: Record<string, unknown>
    }

export type ComponentPreviewNotice = {
  reason: 'invalid' | 'missing'
} | null

export type CompiledEntityPreviewModule = {
  componentHasParameters: boolean | null
  componentPreviewNotice: ComponentPreviewNotice
  default: (props: PreviewEntityModuleProps) => ReactNode
}

type PreviewModuleRegistry = Record<
  string,
  {
    jsxRuntime: Record<string, unknown>
    react: Record<string, unknown>
  }
>

type LiteWikiPreviewCompileError = Error & {
  hint?: string
  origin?: string
  reason?: string
  title?: string
}

let previewScopeCounter = 0

export type CompileEntityForPreviewOptions = {
  currentEntity: PreviewEntity
  signal?: AbortSignal
  userComponents: PreviewComponent[]
  userStyles: PreviewStyle[]
}

export function createEntityPreviewCompiler(resourceStore: ResourceStore) {
  const previewEngine = createPreviewEngine(resourceStore)

  return async function compileEntityForPreview(
    options: CompileEntityForPreviewOptions,
  ): Promise<CompiledEntityPreviewModule> {
    const { currentEntity, userComponents, userStyles } = options
    const currentComponentPath = currentEntity.kind === 'component' ? currentEntity.path : undefined
    const compileResult = await previewEngine.compile(
      {
        components: userComponents.map(toPreviewCompileEntity),
        currentEntity: toPreviewCompileEntity(currentEntity),
        styles: userStyles.map((style) => ({ path: style.path, text: style.source, type: style.contentType })),
        variables: listVariableResources(resourceStore),
      },
      { signal: options.signal },
    )
    const compiledModuleCache = new Map<
      LiteWikiComponentPath,
      { dependencies: LiteWikiComponentPath[]; source: string }
    >(
      Object.entries(compileResult.components).map(([path, module]) => [
        path as LiteWikiComponentPath,
        {
          dependencies: module.dependencies as LiteWikiComponentPath[],
          source: module.source,
        },
      ]),
    )
    const moduleUrls = new Map<LiteWikiComponentPath, string>()
    const auxiliaryModuleUrls = new Map<string, string>()
    const scopeId = registerPreviewScope()
    let reactModuleUrl: string | null = null
    let jsxRuntimeModuleUrl: string | null = null

    try {
      reactModuleUrl = createImportableModuleUrl(createRegistryBackedModuleSource(scopeId, 'react', React))
      jsxRuntimeModuleUrl = createImportableModuleUrl(
        createRegistryBackedModuleSource(scopeId, 'jsxRuntime', jsxRuntime),
      )
      const compiledRuntimeModuleUrl = await createRuntimeModuleUrl(compileResult.current.source, currentComponentPath)

      try {
        const runtimeModule = (await import(compiledRuntimeModuleUrl)) as DocumentRuntimeModule
        let componentHasParameters: boolean | null = null
        let resolvedComponentPreview: ResolvedComponentPreview | null = null

        if (currentEntity.kind === 'component') {
          componentHasParameters = typeof runtimeModule.default === 'function' && runtimeModule.default.length > 0
          resolvedComponentPreview = await resolveComponentPreview({
            createRuntimeModuleUrl,
            defaultExport: runtimeModule.default,
            hasParameters: componentHasParameters,
            originPath: currentEntity.path,
            previewSource: currentEntity.previewSource,
            compiledPreviewSource: compileResult.previewSource,
          })
        }

        return {
          default: function PreviewEntityModule(props) {
            const defaultExport = runtimeModule.default

            if (typeof defaultExport === 'function') {
              const componentProps =
                resolvedComponentPreview?.mode === 'props'
                  ? {
                      components: props.components,
                      ...resolvedComponentPreview.props,
                    }
                  : {
                      components: props.components,
                    }

              return React.createElement(defaultExport as React.ComponentType<Record<string, unknown>>, componentProps)
            }

            if (React.isValidElement(defaultExport)) {
              return defaultExport
            }

            if (defaultExport === null || defaultExport === undefined) {
              return null
            }

            return React.createElement('pre', null, String(defaultExport))
          },
          componentHasParameters,
          componentPreviewNotice: resolvedComponentPreview?.notice ?? null,
        }
      } finally {
        URL.revokeObjectURL(compiledRuntimeModuleUrl)
      }
    } finally {
      if (reactModuleUrl) URL.revokeObjectURL(reactModuleUrl)
      if (jsxRuntimeModuleUrl) URL.revokeObjectURL(jsxRuntimeModuleUrl)
      for (const moduleUrl of moduleUrls.values()) {
        URL.revokeObjectURL(moduleUrl)
      }
      for (const moduleUrl of auxiliaryModuleUrls.values()) {
        URL.revokeObjectURL(moduleUrl)
      }
      unregisterPreviewScope(scopeId)
    }

    async function ensureCompiledComponent(
      path: LiteWikiComponentPath,
      stack: LiteWikiComponentPath[],
    ): Promise<{ dependencies: LiteWikiComponentPath[]; source: string }> {
      if (stack.includes(path)) {
        throw createDocumentModuleError(
          `暂不支持循环组件导入：${[...stack, path].join(' -> ')}`,
          'lite-wiki:component-import',
        )
      }

      const existingPromise = compiledModuleCache.get(path)
      if (existingPromise) return existingPromise

      throw createDocumentModuleError(`未找到可导入的组件“${path}”。`, 'lite-wiki:component-import')
    }

    async function createComponentModuleUrl(path: LiteWikiComponentPath): Promise<string> {
      const existingUrl = moduleUrls.get(path)
      if (existingUrl) return existingUrl

      const compiledModule = await ensureCompiledComponent(path, [])
      const nextUrl = await createRuntimeModuleUrl(compiledModule.source, path)
      moduleUrls.set(path, nextUrl)
      return nextUrl
    }

    async function createRuntimeModuleUrl(source: string, originPath?: LiteWikiComponentPath): Promise<string> {
      const dependencyUrls = await Promise.all(
        collectRuntimeDependencies(source, originPath).map(
          async (specifier) => [specifier, await resolveDependencyModuleUrl(specifier, originPath)] as const,
        ),
      )

      return createImportableModuleUrl(
        rewriteModuleSpecifiers(
          source,
          Object.fromEntries([
            ['react', reactModuleUrl ?? ''],
            ['react/jsx-runtime', jsxRuntimeModuleUrl ?? ''],
            ...dependencyUrls,
          ]),
        ),
      )
    }

    async function resolveDependencyModuleUrl(specifier: string, originPath?: LiteWikiComponentPath): Promise<string> {
      const componentPath = resolveComponentDependencyPath(specifier, originPath)
      if (componentPath) {
        return createComponentModuleUrl(componentPath)
      }
      const localCssModuleFilePath = resolveLocalCssModuleFilePath(specifier, originPath)
      if (localCssModuleFilePath) {
        const compiledStyle = compileResult.styles[localCssModuleFilePath]
        if (!compiledStyle) {
          throw createDocumentModuleError(
            `未找到可导入的 CSS Module“${localCssModuleFilePath}”。`,
            'lite-wiki:preview-import',
          )
        }
        return createAuxiliaryModuleUrl(localCssModuleFilePath, compiledStyle.source)
      }
      if (isVarFileSpecifier(specifier)) {
        const compiledVariable = compileResult.variables[specifier]
        if (!compiledVariable) {
          throw createDocumentModuleError(`未找到可导入的变量文件“${specifier}”。`, 'lite-wiki:var-import')
        }
        return createAuxiliaryModuleUrl(specifier, compiledVariable.source)
      }
      throw createDocumentModuleError(`不支持的模块导入：${specifier}`, 'lite-wiki:preview-import')
    }

    function createAuxiliaryModuleUrl(specifier: string, source: string): string {
      const existingUrl = auxiliaryModuleUrls.get(specifier)
      if (existingUrl) return existingUrl

      const nextUrl = createImportableModuleUrl(source)
      auxiliaryModuleUrls.set(specifier, nextUrl)
      return nextUrl
    }
  }
}

function listVariableResources(resourceStore: ResourceStore) {
  return resourceStore.list({ prefix: 'lw://resource/' }).flatMap((metadata) => {
    if (metadata.attributes.resourceType !== 'variable') return []
    const content = resourceStore.read(metadata.address)
    if (!content || content.kind !== 'text') return []
    return [
      {
        path: metadata.address.canonicalUri,
        text: content.text,
        type: content.mimeType,
      },
    ]
  })
}

function collectRuntimeDependencies(source: string, originPath?: LiteWikiComponentPath): string[] {
  return collectModuleSpecifiers(source).filter((specifier) => {
    return (
      resolveComponentDependencyPath(specifier, originPath) !== null ||
      resolveLocalCssModuleFilePath(specifier, originPath) !== null ||
      isVarFileSpecifier(specifier)
    )
  })
}

function isVarFileSpecifier(specifier: string): boolean {
  return parseResourceUri(specifier)?.namespace === 'resource' && specifier.endsWith('.json')
}

function createImportableModuleUrl(source: string): string {
  return URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
}

function createRegistryBackedModuleSource(
  scopeId: string,
  registryField: keyof PreviewModuleRegistry[string],
  exportsObject: Record<string, unknown>,
): string {
  const exportNames = Object.keys(exportsObject).filter(isSafeExportName)
  const serializedScopeId = JSON.stringify(scopeId)
  return `const registry = globalThis[Symbol.for(${JSON.stringify(previewModuleRegistryKeyDescription)})] ?? {}
const scope = registry[${serializedScopeId}]
if (!scope) throw new Error('未找到 LiteWiki 预览模块作用域。')
const exportsObject = scope[${JSON.stringify(registryField)}] ?? {}${
    exportNames.length > 0
      ? `\n${exportNames.map((name) => `export const ${name} = exportsObject[${JSON.stringify(name)}]`).join('\n')}`
      : ''
  }
export default exportsObject`
}

function registerPreviewScope(): string {
  const scopeId = `preview-${Date.now().toString(36)}-${previewScopeCounter}`
  previewScopeCounter += 1
  getPreviewModuleRegistry()[scopeId] = {
    jsxRuntime,
    react: React,
  }
  return scopeId
}

function unregisterPreviewScope(scopeId: string) {
  delete getPreviewModuleRegistry()[scopeId]
}

function getPreviewModuleRegistry(): PreviewModuleRegistry {
  const globalRecord = globalThis as Record<PropertyKey, unknown>
  const registryKey = Symbol.for(previewModuleRegistryKeyDescription)
  const existingRegistry = globalRecord[registryKey]

  if (existingRegistry && typeof existingRegistry === 'object') {
    return existingRegistry as PreviewModuleRegistry
  }

  const nextRegistry: PreviewModuleRegistry = {}
  globalRecord[registryKey] = nextRegistry
  return nextRegistry
}

function isSafeExportName(name: string): boolean {
  return name !== 'default' && name !== '__esModule' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)
}

function createDocumentModuleError(message: string, origin: string): LiteWikiPreviewCompileError {
  const error = new Error(message) as LiteWikiPreviewCompileError

  error.origin = origin
  error.reason = message
  return error
}

async function resolveComponentPreview(options: {
  compiledPreviewSource: string | null
  createRuntimeModuleUrl: (source: string, originPath?: LiteWikiComponentPath) => Promise<string>
  defaultExport: unknown
  hasParameters: boolean
  originPath: LiteWikiComponentPath
  previewSource: string
}): Promise<ResolvedComponentPreview> {
  const { compiledPreviewSource, createRuntimeModuleUrl, defaultExport, hasParameters, originPath, previewSource } =
    options
  if (typeof defaultExport !== 'function') {
    return {
      mode: 'fallback',
      notice: null,
    }
  }

  if (previewSource.trim() === '') {
    return {
      mode: 'fallback',
      notice: hasParameters ? { reason: 'missing' } : null,
    }
  }

  if (!compiledPreviewSource) {
    return {
      mode: 'fallback',
      notice: hasParameters ? { reason: 'invalid' } : null,
    }
  }
  const previewModuleUrl = await createRuntimeModuleUrl(compiledPreviewSource, originPath)
  let previewExport: unknown

  try {
    const previewModule = (await import(previewModuleUrl)) as DocumentRuntimeModule
    previewExport = previewModule.default
  } finally {
    URL.revokeObjectURL(previewModuleUrl)
  }
  const previewDefinition = parseComponentPreviewDefinition(previewExport)

  if (!previewDefinition) {
    return {
      mode: 'fallback',
      notice: hasParameters ? { reason: 'invalid' } : null,
    }
  }

  return {
    mode: 'props',
    notice: null,
    props: previewDefinition.props,
  }
}

function parseComponentPreviewDefinition(previewExport: unknown): ComponentPreviewDefinition | null {
  if (!isRecord(previewExport) || Array.isArray(previewExport)) {
    return null
  }

  if (!isComponentPreviewProps(previewExport.props)) {
    return null
  }

  return {
    props: previewExport.props,
  }
}

function isComponentPreviewProps(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && !Array.isArray(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object'
}

function toPreviewCompileEntity(entity: PreviewEntity): PreviewCompileEntity {
  return {
    contentType: entity.contentType,
    ...(entity.kind === 'component' ? { id: entity.id, previewSource: entity.previewSource } : {}),
    kind: entity.kind,
    path: entity.path,
    source: entity.source,
    title: entity.title,
  }
}
