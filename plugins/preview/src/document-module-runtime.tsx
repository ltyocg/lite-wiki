import {
  defineSharedObjectKey,
  getGlobalSharedObjectRegistry,
  type ResourceId,
  type ResourceStore,
  sharedObjectRegistryGlobalSymbolDescription,
} from '@lite-wiki/core'
import type { CssModuleServices } from '@lite-wiki/css-modules'
import { readComponentResourceRecord, readStyleResourceRecord } from '@lite-wiki/document-organization/local-store.ts'
import {
  collectModuleRequests,
  isRelativeImportSpecifier,
  type ModuleRequest,
  parseLiteWikiUserResourceSpecifier,
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath,
  rewriteModuleRequests,
} from '@lite-wiki/wiki-domain/component-imports.ts'
import type {
  LiteWikiDocumentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '@lite-wiki/wiki-domain/types.ts'
import type { ReactNode } from 'react'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { createPreviewEngine } from './preview-engine.ts'
import type { PreviewCompileEntity } from './preview-types.ts'

const previewModuleRegistryKeyDescription = 'lite-wiki.preview-module-registry'
const previewModuleRegistryKey = defineSharedObjectKey<PreviewModuleRegistry>(previewModuleRegistryKeyDescription)

export type PreviewDocument = {
  contentType: LiteWikiDocumentContentType
  kind: 'document'
  path: string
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

export function createEntityPreviewCompiler(resourceStore: ResourceStore, cssModules: CssModuleServices) {
  const previewEngine = createPreviewEngine(resourceStore, cssModules)

  return async function compileEntityForPreview(
    options: CompileEntityForPreviewOptions,
  ): Promise<CompiledEntityPreviewModule> {
    const { currentEntity, userComponents, userStyles } = options
    const availableComponents = mergePreviewComponents(resourceStore, userComponents)
    const availableStyles = mergePreviewStyles(resourceStore, userStyles)
    const currentComponentPath = currentEntity.kind === 'component' ? currentEntity.path : undefined
    const compileResult = await previewEngine.compile(
      {
        components: availableComponents.map(toPreviewCompileEntity),
        currentEntity: toPreviewCompileEntity(currentEntity),
        modules: listRuntimeModuleResources(resourceStore),
        styles: availableStyles.map((style) => ({ path: style.path, text: style.source, type: style.contentType })),
        variables: listVariableResources(resourceStore),
      },
      { signal: options.signal },
    )
    const compiledModuleCache = new Map<ResourceId, { dependencies: ResourceId[]; source: string }>(
      Object.entries(compileResult.components).map(([path, module]) => [
        path,
        {
          dependencies: module.dependencies,
          source: module.source,
        },
      ]),
    )
    const moduleUrls = new Map<ResourceId, string>()
    const runtimeModuleUrls = new Map<ResourceId, string>()
    const resolvingRuntimeModules = new Set<ResourceId>()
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
      for (const moduleUrl of runtimeModuleUrls.values()) {
        URL.revokeObjectURL(moduleUrl)
      }
      unregisterPreviewScope(scopeId)
    }

    async function ensureCompiledComponent(
      path: ResourceId,
      stack: ResourceId[],
    ): Promise<{ dependencies: ResourceId[]; source: string }> {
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

    async function createComponentModuleUrl(path: ResourceId): Promise<string> {
      const existingUrl = moduleUrls.get(path)
      if (existingUrl) return existingUrl

      const compiledModule = await ensureCompiledComponent(path, [])
      const nextUrl = await createRuntimeModuleUrl(compiledModule.source, path)
      moduleUrls.set(path, nextUrl)
      return nextUrl
    }

    async function createRuntimeModuleUrl(source: string, originPath?: ResourceId): Promise<string> {
      const dependencyUrls = new Map<string, string>()
      for (const request of collectRuntimeDependencies(source, originPath, resourceStore)) {
        dependencyUrls.set(createModuleRequestKey(request), await resolveDependencyModuleUrl(request, originPath))
      }

      return createImportableModuleUrl(
        rewriteModuleRequests(
          source,
          (request) => {
            if (
              request.attributes.liteWiki === 'user-resource' ||
              parseLiteWikiUserResourceSpecifier(request.specifier) !== null
            ) {
              return dependencyUrls.get(createModuleRequestKey(request)) ?? null
            }
            if (request.specifier === 'react') return reactModuleUrl
            if (request.specifier === 'react/jsx-runtime') return jsxRuntimeModuleUrl
            return dependencyUrls.get(createModuleRequestKey(request)) ?? null
          },
          { removeAttribute: 'liteWiki' },
        ),
      )
    }

    async function resolveDependencyModuleUrl(request: ModuleRequest, originPath?: ResourceId): Promise<string> {
      const specifier = request.specifier
      const userResourceId = parseLiteWikiUserResourceSpecifier(specifier)
      if (userResourceId !== null) {
        if (compiledModuleCache.has(userResourceId)) {
          return createComponentModuleUrl(userResourceId)
        }
        const directStyle = compileResult.styles[userResourceId]
        if (directStyle) return createAuxiliaryModuleUrl(userResourceId, directStyle.source)
        const directVariable = compileResult.variables[userResourceId]
        if (directVariable) return createAuxiliaryModuleUrl(userResourceId, directVariable.source)
      }

      const componentPath = isRelativeImportSpecifier(specifier)
        ? resolveComponentDependencyPath(specifier, originPath)
        : null
      if (componentPath) {
        return createComponentModuleUrl(componentPath)
      }
      const localCssModuleFilePath = isRelativeImportSpecifier(specifier)
        ? resolveLocalCssModuleFilePath(specifier, originPath)
        : null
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
      if (isVarFileSpecifier(request)) {
        const compiledVariable = compileResult.variables[specifier]
        if (!compiledVariable) {
          throw createDocumentModuleError(`未找到可导入的变量文件“${specifier}”。`, 'lite-wiki:var-import')
        }
        return createAuxiliaryModuleUrl(specifier, compiledVariable.source)
      }

      const runtimeModule = findRuntimeModuleRecord(resourceStore, specifier)
      if (runtimeModule) {
        const existingUrl = runtimeModuleUrls.get(runtimeModule.id)
        if (existingUrl) return existingUrl
        if (resolvingRuntimeModules.has(runtimeModule.id)) {
          throw createDocumentModuleError(`运行时模块存在循环依赖：${runtimeModule.id}`, 'lite-wiki:preview-import')
        }
        if (runtimeModule.content.kind !== 'text') {
          throw createDocumentModuleError(`运行时模块不是文本资源：${runtimeModule.id}`, 'lite-wiki:preview-import')
        }
        resolvingRuntimeModules.add(runtimeModule.id)
        try {
          const nextUrl = await createRuntimeModuleUrl(runtimeModule.content.text, runtimeModule.id)
          runtimeModuleUrls.set(runtimeModule.id, nextUrl)
          return nextUrl
        } finally {
          resolvingRuntimeModules.delete(runtimeModule.id)
        }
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

function mergePreviewComponents(
  resourceStore: ResourceStore,
  currentComponents: readonly PreviewComponent[],
): PreviewComponent[] {
  const components = new Map<string, PreviewComponent>()
  for (const record of resourceStore.readRecords({ resourceType: 'component' })) {
    const component = readComponentResourceRecord(record)
    if (!component) continue
    components.set(component.path, {
      ...component,
      contentType: component.contentType as PreviewComponent['contentType'],
      id: component.path,
      kind: 'component',
    })
  }
  for (const component of currentComponents) components.set(component.path, component)
  return [...components.values()]
}

function mergePreviewStyles(resourceStore: ResourceStore, currentStyles: readonly PreviewStyle[]): PreviewStyle[] {
  const styles = new Map<string, PreviewStyle>()
  for (const record of resourceStore.readRecords({ resourceType: 'style' })) {
    const style = readStyleResourceRecord(record)
    if (!style) continue
    styles.set(style.path, {
      ...style,
      contentType: style.contentType as PreviewStyle['contentType'],
    })
  }
  for (const style of currentStyles) styles.set(style.path, style)
  return [...styles.values()]
}

function listVariableResources(resourceStore: ResourceStore) {
  return resourceStore.readRecords({ resourceType: 'variable' }).flatMap((record) => {
    if (record.content.kind !== 'text') return []
    return [
      {
        path: record.id,
        text: record.content.text,
        type: record.content.mimeType,
      },
    ]
  })
}

function listRuntimeModuleResources(resourceStore: ResourceStore) {
  return resourceStore.readRecords().flatMap((record) => {
    if ((record.origin.kind === 'user' && !record.id.startsWith('$:/')) || record.content.kind !== 'text') return []
    if (record.content.mimeType !== 'application/javascript') return []
    if (!record.id.startsWith('$:/') && typeof record.fields.moduleAlias !== 'string') return []
    return [
      {
        moduleAlias: typeof record.fields.moduleAlias === 'string' ? record.fields.moduleAlias : undefined,
        path: record.id,
        text: record.content.text,
        type: record.content.mimeType,
      },
    ]
  })
}

function findRuntimeModuleRecord(resourceStore: ResourceStore, specifier: string) {
  if (specifier.startsWith('$:/')) {
    return resourceStore.read(specifier)
  }
  const record = resourceStore
    .readRecords()
    .find(
      (candidate) =>
        candidate.fields.moduleAlias === specifier &&
        (candidate.origin.kind === 'dependency' || candidate.id.startsWith('$:/')),
    )
  return record ?? null
}

function collectRuntimeDependencies(
  source: string,
  originPath: ResourceId | undefined,
  resourceStore: ResourceStore,
): ModuleRequest[] {
  return collectModuleRequests(source).filter((request) => {
    const specifier = request.specifier
    return (
      parseLiteWikiUserResourceSpecifier(request.specifier) !== null ||
      request.attributes.liteWiki === 'user-resource' ||
      (isRelativeImportSpecifier(specifier) && resolveComponentDependencyPath(specifier, originPath) !== null) ||
      (isRelativeImportSpecifier(specifier) && resolveLocalCssModuleFilePath(specifier, originPath) !== null) ||
      isVarFileSpecifier(request) ||
      isRuntimeModuleSpecifier(request, resourceStore)
    )
  })
}

function createModuleRequestKey(request: ModuleRequest): string {
  return `${request.specifier}\0${JSON.stringify(Object.entries(request.attributes).sort())}`
}

function isVarFileSpecifier(request: ModuleRequest): boolean {
  const specifier = request.specifier
  return (
    request.attributes.liteWiki === 'user-resource' &&
    !specifier.startsWith('$:/') &&
    !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(specifier) &&
    specifier.endsWith('.json')
  )
}

function isRuntimeModuleSpecifier(request: ModuleRequest, resourceStore: ResourceStore): boolean {
  if (request.attributes.type !== undefined) return false
  if (request.attributes.liteWiki === 'user-resource') return false
  if (request.specifier === 'react' || request.specifier === 'react/jsx-runtime') return false
  if (request.specifier.startsWith('$:/')) {
    return resourceStore.stat(request.specifier)?.mimeType === 'application/javascript'
  }
  return resourceStore
    .readRecords()
    .some(
      (metadata) =>
        metadata.fields.moduleAlias === request.specifier &&
        (metadata.origin.kind === 'dependency' || metadata.id.startsWith('$:/')),
    )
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
  return `const sharedObjects = globalThis[Symbol.for(${JSON.stringify(sharedObjectRegistryGlobalSymbolDescription)})]
if (!sharedObjects) throw new Error('未找到 LiteWiki 共享对象注册表。')
const registry = sharedObjects.get(${JSON.stringify(previewModuleRegistryKeyDescription)}) ?? {}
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
  const sharedObjects = getGlobalSharedObjectRegistry()
  const existingRegistry = sharedObjects.get(previewModuleRegistryKey)
  if (existingRegistry) return existingRegistry

  const nextRegistry: PreviewModuleRegistry = {}
  sharedObjects.set(previewModuleRegistryKey, nextRegistry)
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
  createRuntimeModuleUrl: (source: string, originPath?: ResourceId) => Promise<string>
  defaultExport: unknown
  hasParameters: boolean
  originPath: ResourceId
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
