import { type DependencyResourceBundle, isPluginResourceBundle, type StoreReader } from '@lite-wiki/core'
import { getCssModuleRuntime } from '@lite-wiki/css-modules/api'
import { createReactModuleSupply, type ReactModuleSupply } from '@lite-wiki/react/module-supply'
import {
  defineSharedKey,
  getSharedSingletons,
  isTextMimeType,
  runtimeGlobalSymbolDescription,
  runtimeResolverAttributeKey
} from '@lite-wiki/runtime'
import type {
  LiteWikiDocumentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity
} from '@lite-wiki/wiki-domain/helpers'
import {
  isRelativeImportSpecifier,
  type ModuleRequest,
  parseComponentResourceId,
  readComponentResourceRecord,
  readStyleResourceRecord,
  readWorkspaceDocuments,
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath,
  rewriteModuleRequests
} from '@lite-wiki/wiki-domain/helpers'
import type { ReactNode } from 'react'
import * as React from 'react'
import { assertPreviewContentTypes } from './content-types.ts'
import { assertPreviewImportResolvers, parseResolverResourceSpecifier } from './import-resolvers.ts'
import type { PreviewCompileEntity } from './preview-compiler.ts'
import { createPreviewEngine } from './preview-engine.ts'
import { collectPreviewRuntimeDependencies, createPreviewModuleRequestKey } from './preview-module-resolution.ts'
import type { PreviewProviderOptions } from './preview-provider.ts'
import { resolvePublicRuntimeModuleId } from './public-runtime-modules.ts'
import * as previewUser from './user.ts'

const previewModuleRegistryKeyDescription = 'lite-wiki.preview-module-registry'
const previewModuleRegistryKey = defineSharedKey<PreviewModuleRegistry>(previewModuleRegistryKeyDescription)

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

/** 组件预览提示的翻译信息；key 由 preview 自己声明，显示侧直接使用。 */
export type ComponentPreviewNotice = {
  translationKey: string
  translationTitleKey: string
} | null

export type CompiledEntityPreviewModule = {
  componentHasParameters: boolean | null
  componentPreviewNotice: ComponentPreviewNotice
  default: (props: PreviewEntityModuleProps) => ReactNode
}

type PreviewModuleRegistry = Record<
  string,
  {
    defaultComponents?: Record<string, unknown>
    previewUser: Record<string, unknown>
  }
>

type LiteWikiPreviewCompileError = Error & {
  hint?: string
  origin?: string
  reason?: string
  title?: string
  translationKey?: string
  translationHintKey?: string
  translationTitleKey?: string
  values?: Record<string, string | number>
}

let previewScopeCounter = 0

export type CompileEntityForPreviewOptions = {
  currentEntity: PreviewEntity
  /** 渲染层注入的文档默认 components；被导入文档经共享单例读取。 */
  defaultComponents?: Record<string, unknown>
  signal?: AbortSignal
  userComponents: PreviewComponent[]
  userDocuments: PreviewDocument[]
  userStyles: PreviewStyle[]
}

export function createEntityPreviewCompiler(resourceStore: StoreReader, dependencies: PreviewProviderOptions) {
  const css = getCssModuleRuntime()
  const previewEngine = createPreviewEngine(resourceStore, { signal: dependencies.signal, worker: dependencies.worker })

  return async function compileEntityForPreview(
    options: CompileEntityForPreviewOptions
  ): Promise<CompiledEntityPreviewModule> {
    const { currentEntity, userComponents, userDocuments, userStyles } = options
    dependencies.signal?.throwIfAborted()
    const availableComponents = mergePreviewComponents(resourceStore, userComponents)
    const availableStyles = mergePreviewStyles(resourceStore, userStyles)
    const availableDocuments = mergePreviewDocuments(resourceStore, userDocuments)
    const currentComponentPath = currentEntity.kind === 'component' ? currentEntity.path : undefined
    const importResolvers = collectPreviewImportResolvers(resourceStore)
    const contentHandlers = collectPreviewContentHandlers(resourceStore)
    const compileResult = await previewEngine.compile(
      {
        components: availableComponents.map(toPreviewCompileEntity),
        contentHandlers,
        currentEntity: toPreviewCompileEntity(currentEntity),
        documents: availableDocuments.map(toPreviewCompileEntity),
        importResolvers,
        modules: listRuntimeModuleResources(resourceStore),
        styles: availableStyles.map((style) => ({ path: style.path, text: style.source, type: style.contentType }))
      },
      { signal: options.signal }
    )
    dependencies.signal?.throwIfAborted()
    const compiledModuleCache = new Map<string, string>(
      Object.entries(compileResult.components).map(([path, module]) => [path, module.source])
    )
    const compiledDocuments = compileResult.documents
    const moduleUrls = new Map<string, string>()
    const documentUrls = new Map<string, string>()
    const documentInnerUrls = new Map<string, string>()
    const runtimeModuleUrls = new Map<string, string>()
    const resolvingRuntimeModules = new Set<string>()
    const auxiliaryModuleUrls = new Map<string, string>()
    const scopeId = registerPreviewScope(options.defaultComponents)
    let reactSupply: ReactModuleSupply | null = null

    try {
      reactSupply = createReactModuleSupply()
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
            compiledPreviewSource: compileResult.previewSource
          })
        }

        const withCommands = (children: ReactNode) =>
          React.createElement(
            previewUser.PreviewNavigationProvider,
            { openDocument: dependencies.openDocument },
            children
          )
        const PreviewEntityModule: CompiledEntityPreviewModule['default'] = function PreviewEntityModule(props) {
          const defaultExport = runtimeModule.default

          if (typeof defaultExport === 'function') {
            const componentProps =
              resolvedComponentPreview?.mode === 'props'
                ? {
                    components: props.components,
                    ...resolvedComponentPreview.props
                  }
                : {
                    components: props.components
                  }

            return withCommands(
              React.createElement(defaultExport as React.ComponentType<Record<string, unknown>>, componentProps)
            )
          }

          if (React.isValidElement(defaultExport)) {
            return withCommands(defaultExport)
          }

          if (defaultExport === null || defaultExport === undefined) {
            return null
          }

          return React.createElement('pre', null, String(defaultExport))
        }
        return {
          default: PreviewEntityModule,
          componentHasParameters,
          componentPreviewNotice: resolvedComponentPreview?.notice ?? null
        }
      } finally {
        URL.revokeObjectURL(compiledRuntimeModuleUrl)
      }
    } finally {
      reactSupply?.dispose()
      for (const moduleUrl of moduleUrls.values()) {
        URL.revokeObjectURL(moduleUrl)
      }
      for (const moduleUrl of documentUrls.values()) {
        URL.revokeObjectURL(moduleUrl)
      }
      for (const moduleUrl of documentInnerUrls.values()) {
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

    /** 运行时只回放 worker 已编译的组件产物；依赖解析与循环检测都在编译期完成。 */
    function getCompiledComponentSource(path: string): string {
      const source = compiledModuleCache.get(path)
      if (source === undefined) {
        throw createDocumentModuleError(`Component not found for import: ${path}`, 'lite-wiki:component-import', {
          translationKey: '@lite-wiki/preview:componentNotFound',
          values: { path }
        })
      }
      return source
    }

    async function createComponentModuleUrl(path: string): Promise<string> {
      const existingUrl = moduleUrls.get(path)
      if (existingUrl) return existingUrl

      const nextUrl = await createRuntimeModuleUrl(getCompiledComponentSource(path), path)
      moduleUrls.set(path, nextUrl)
      return nextUrl
    }

    async function createDocumentModuleUrl(path: string): Promise<string> {
      const existingUrl = documentUrls.get(path)
      if (existingUrl) return existingUrl

      const compiled = compiledDocuments[path]
      if (!compiled) {
        throw createDocumentModuleError(`Document not found for import: ${path}`, 'lite-wiki:document-import', {
          translationKey: '@lite-wiki/preview:documentNotFound',
          values: { path }
        })
      }

      // 文档编译产物 originPath 恒为 undefined；外层包装模块补上默认 components。
      const innerUrl = await createRuntimeModuleUrl(compiled.source, undefined)
      documentInnerUrls.set(path, innerUrl)
      const nextUrl = createImportableModuleUrl(createImportedDocumentModuleSource(scopeId, innerUrl))
      documentUrls.set(path, nextUrl)
      return nextUrl
    }

    async function createRuntimeModuleUrl(source: string, originPath?: string): Promise<string> {
      const dependencyUrls = new Map<string, string>()
      for (const request of collectPreviewRuntimeDependencies(source, originPath, (runtimeRequest) =>
        isRuntimeModuleSpecifier(runtimeRequest, resourceStore)
      )) {
        dependencyUrls.set(
          createPreviewModuleRequestKey(request),
          await resolveDependencyModuleUrl(request, originPath)
        )
      }

      const rewrittenSource = rewriteModuleRequests(
        source,
        (request) => {
          if (
            request.attributes[runtimeResolverAttributeKey] !== undefined ||
            parseResolverResourceSpecifier(request.specifier) !== null ||
            parseComponentResourceId(request.specifier) !== null
          ) {
            return dependencyUrls.get(createPreviewModuleRequestKey(request)) ?? null
          }
          if (request.specifier === 'react') return reactSupply?.reactModuleUrl ?? null
          if (request.specifier === 'react/jsx-runtime') return reactSupply?.jsxRuntimeModuleUrl ?? null
          return dependencyUrls.get(createPreviewModuleRequestKey(request)) ?? null
        },
        { removeAttribute: (request) => (request.attributes.type === 'text' ? 'type' : runtimeResolverAttributeKey) }
      )
      return createImportableModuleUrl(rewrittenSource)
    }

    async function resolveDependencyModuleUrl(request: ModuleRequest, originPath?: string): Promise<string> {
      const specifier = request.specifier
      const resolverResource = parseResolverResourceSpecifier(specifier)
      if (resolverResource !== null) {
        // resolver 名称标记说明符按文档标题路径解析；未注册名称到不了运行时（编译期已拒绝）。
        return createDocumentModuleUrl(resolverResource.resourceId)
      }

      const componentResource = parseComponentResourceId(specifier)
      if (componentResource !== null) {
        if (compiledModuleCache.has(componentResource.path)) {
          return createComponentModuleUrl(componentResource.path)
        }
        const directStyle = compileResult.styles[componentResource.path]
        if (directStyle) return createAuxiliaryModuleUrl(componentResource.path, directStyle.source)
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
            `CSS module not found for import: ${localCssModuleFilePath}`,
            'lite-wiki:preview-import',
            {
              translationKey: '@lite-wiki/preview:cssModuleNotFound',
              values: { path: localCssModuleFilePath }
            }
          )
        }
        return createAuxiliaryModuleUrl(localCssModuleFilePath, compiledStyle.source)
      }
      if (
        specifier === '@lite-wiki/preview' ||
        specifier === '@lite-wiki/preview/user' ||
        specifier === resolvePublicRuntimeModuleId('@lite-wiki/preview/user') ||
        specifier === '$:/plugins/@lite-wiki/preview/user.ts'
      ) {
        return createAuxiliaryModuleUrl(
          'preview-user-api',
          createRegistryBackedModuleSource(scopeId, 'previewUser', previewUser)
        )
      }
      const runtimeModule = findRuntimeModuleRecord(resourceStore, specifier)
      if (runtimeModule) {
        if (request.attributes.type === 'text' && isTextMimeType(runtimeModule.content.mimeType)) {
          return createAuxiliaryModuleUrl(
            runtimeModule.id,
            `export default ${JSON.stringify(runtimeModule.content.data)}`
          )
        }
        const existingUrl = runtimeModuleUrls.get(runtimeModule.id)
        if (existingUrl) return existingUrl
        if (resolvingRuntimeModules.has(runtimeModule.id)) {
          throw createDocumentModuleError(
            `Runtime module dependency cycle: ${runtimeModule.id}`,
            'lite-wiki:preview-import'
          )
        }
        if (!isTextMimeType(runtimeModule.content.mimeType)) {
          throw createDocumentModuleError(
            `Runtime module is not a text resource: ${runtimeModule.id}`,
            'lite-wiki:preview-import'
          )
        }
        resolvingRuntimeModules.add(runtimeModule.id)
        try {
          const nextUrl = await createRuntimeModuleUrl(runtimeModule.content.data, runtimeModule.id)
          runtimeModuleUrls.set(runtimeModule.id, nextUrl)
          return nextUrl
        } finally {
          resolvingRuntimeModules.delete(runtimeModule.id)
        }
      }
      throw createDocumentModuleError(`Unsupported module import: ${specifier}`, 'lite-wiki:preview-import', {
        translationKey: '@lite-wiki/preview:unsupportedImport',
        values: { specifier }
      })
    }

    function createAuxiliaryModuleUrl(specifier: string, source: string): string {
      const existingUrl = auxiliaryModuleUrls.get(specifier)
      if (existingUrl) return existingUrl

      let nextSource = source
      if (compileResult.styles[specifier]) {
        const original = availableStyles.find((style) => style.path === specifier)?.source
        if (original === undefined)
          throw createDocumentModuleError('CSS Module source is missing: ' + specifier, 'lite-wiki:preview-import')
        nextSource = 'export default ' + JSON.stringify(css.createModule(original, specifier))
      }
      const nextUrl = createImportableModuleUrl(nextSource)
      auxiliaryModuleUrls.set(specifier, nextUrl)
      return nextUrl
    }
  }
}

function mergePreviewComponents(
  resourceStore: StoreReader,
  currentComponents: readonly PreviewComponent[]
): PreviewComponent[] {
  const components = new Map<string, PreviewComponent>()
  for (const record of resourceStore.listResources({ resourceType: 'component' })) {
    const component = readComponentResourceRecord(record)
    if (!component) continue
    components.set(component.path, {
      ...component,
      contentType: component.contentType as PreviewComponent['contentType'],
      kind: 'component'
    })
  }
  for (const component of currentComponents) components.set(component.path, component)
  return [...components.values()]
}

function mergePreviewStyles(resourceStore: StoreReader, currentStyles: readonly PreviewStyle[]): PreviewStyle[] {
  const styles = new Map<string, PreviewStyle>()
  for (const record of resourceStore.listResources({ resourceType: 'style' })) {
    const style = readStyleResourceRecord(record)
    if (!style) continue
    styles.set(style.path, {
      ...style,
      contentType: style.contentType as PreviewStyle['contentType']
    })
  }
  for (const style of currentStyles) styles.set(style.path, style)
  return [...styles.values()]
}

function mergePreviewDocuments(
  resourceStore: StoreReader,
  currentDocuments: readonly PreviewDocument[]
): PreviewDocument[] {
  const documents = new Map<string, PreviewDocument>()
  for (const document of readWorkspaceDocuments(resourceStore.listResources({ resourceType: 'document' }))) {
    documents.set(document.canonicalPath, {
      contentType: document.contentType,
      kind: 'document',
      path: document.canonicalPath,
      source: document.source,
      title: document.title
    })
  }
  for (const document of currentDocuments) documents.set(document.path, document)
  return [...documents.values()]
}

function listRuntimeModuleResources(resourceStore: StoreReader) {
  const aliasesByResource = new Map<string, string[]>()
  for (const [moduleAlias, resourceId] of getDependencyModuleAliases(resourceStore)) {
    const aliases = aliasesByResource.get(resourceId) ?? []
    aliases.push(moduleAlias)
    aliasesByResource.set(resourceId, aliases)
  }
  return resourceStore.listResources().flatMap((record) => {
    if (!isTextMimeType(record.content.mimeType)) return []
    if (record.content.mimeType !== 'application/javascript') return []
    const moduleAliases = aliasesByResource.get(record.id) ?? []
    if (!record.id.startsWith('$:/') && moduleAliases.length === 0) return []
    return (moduleAliases.length > 0 ? moduleAliases : [undefined]).map((moduleAlias) => ({
      ...(moduleAlias ? { moduleAlias } : {}),
      path: record.id,
      text: record.content.data,
      type: record.content.mimeType
    }))
  })
}

function findRuntimeModuleRecord(resourceStore: StoreReader, specifier: string) {
  const moduleAliases = getDependencyModuleAliases(resourceStore)
  const publicRuntimeModuleId = resolvePublicRuntimeModuleId(specifier)
  if (publicRuntimeModuleId) return resourceStore.getResource(publicRuntimeModuleId)
  if (specifier.startsWith('$:/')) {
    return resourceStore.getResource(specifier)
  }
  const resourceId = moduleAliases.get(specifier)
  return resourceId ? resourceStore.getResource(resourceId) : null
}

function isRuntimeModuleSpecifier(request: ModuleRequest, resourceStore: StoreReader): boolean {
  if (request.attributes[runtimeResolverAttributeKey] !== undefined) return false
  if (request.specifier === 'react' || request.specifier === 'react/jsx-runtime') return false
  if (resolvePublicRuntimeModuleId(request.specifier) !== null) return true
  if (request.specifier.startsWith('$:/')) {
    const resource = resourceStore.getResource(request.specifier)
    return (
      resource?.content.mimeType === 'application/javascript' ||
      (request.attributes.type === 'text' && resource !== null && isTextMimeType(resource.content.mimeType))
    )
  }
  return getDependencyModuleAliases(resourceStore).has(request.specifier)
}

function getDependencyModuleAliases(resourceStore: StoreReader): Map<string, string> {
  const aliases = new Map<string, string>()
  for (const bundle of resourceStore.listBundles()) {
    if (bundle.bundleType !== 'dependency') continue
    const dependencyBundle = bundle as DependencyResourceBundle
    for (const [moduleAlias, resourceId] of Object.entries(dependencyBundle.moduleAliases)) {
      if (aliases.has(moduleAlias) && aliases.get(moduleAlias) !== resourceId) {
        throw new Error('Dependency module alias conflict: ' + moduleAlias)
      }
      aliases.set(moduleAlias, resourceId)
    }
  }
  return aliases
}

/** 从插件 Bundle 的 manifest 收集已注册的 resolver 名称；每次编译时读取，store 热更新后自然生效。 */
export function collectPreviewImportResolvers(resourceStore: StoreReader): readonly string[] {
  const names = resourceStore
    .listBundles()
    .flatMap((bundle) => (isPluginResourceBundle(bundle) ? (bundle.manifest.importResolvers ?? []) : []))
  assertPreviewImportResolvers(names)
  return names
}

/** 从插件 Bundle 的 manifest 收集 contentType -> handler 模块映射；每次编译时读取，store 热更新后自然生效。 */
export function collectPreviewContentHandlers(resourceStore: StoreReader): Record<string, string> {
  const entries = resourceStore
    .listBundles()
    .flatMap((bundle) => (isPluginResourceBundle(bundle) ? (bundle.manifest.contentTypes ?? []) : []))
  assertPreviewContentTypes(entries)
  return Object.fromEntries(entries.map((entry) => [entry.contentType, entry.module]))
}

function createImportableModuleUrl(source: string): string {
  return URL.createObjectURL(new Blob([source], { type: 'application/javascript' }))
}

/** 被导入文档的包装模块：从共享单例读取本编译作用域的默认 components，透传其余 props。 */
function createImportedDocumentModuleSource(scopeId: string, innerModuleUrl: string): string {
  return `import __liteWikiDocument from ${JSON.stringify(innerModuleUrl)}
const runtime = globalThis[Symbol.for(${JSON.stringify(runtimeGlobalSymbolDescription)})]
const sharedSingletons = runtime.getSharedSingletons()
const registry = sharedSingletons.get(${JSON.stringify(previewModuleRegistryKeyDescription)}) ?? {}
const scope = registry[${JSON.stringify(scopeId)}]
if (!scope) throw new Error('LiteWiki preview module scope not found.')
const defaultComponents = scope.defaultComponents ?? {}
export default function LiteWikiImportedDocument(props = {}) {
  return __liteWikiDocument({ ...props, components: props.components ?? defaultComponents })
}`
}

function createRegistryBackedModuleSource(
  scopeId: string,
  registryField: keyof PreviewModuleRegistry[string],
  exportsObject: Record<string, unknown>
): string {
  const exportNames = Object.keys(exportsObject).filter(isSafeExportName)
  const serializedScopeId = JSON.stringify(scopeId)
  return `const runtime = globalThis[Symbol.for(${JSON.stringify(runtimeGlobalSymbolDescription)})]
const sharedSingletons = runtime.getSharedSingletons()
const registry = sharedSingletons.get(${JSON.stringify(previewModuleRegistryKeyDescription)}) ?? {}
const scope = registry[${serializedScopeId}]
if (!scope) throw new Error('LiteWiki preview module scope not found.')
const exportsObject = scope[${JSON.stringify(registryField)}] ?? {}${
    exportNames.length > 0
      ? `\n${exportNames.map((name) => `export const ${name} = exportsObject[${JSON.stringify(name)}]`).join('\n')}`
      : ''
  }
export default exportsObject`
}

function registerPreviewScope(defaultComponents?: Record<string, unknown>): string {
  const scopeId = `preview-${Date.now().toString(36)}-${previewScopeCounter}`
  previewScopeCounter += 1
  getPreviewModuleRegistry()[scopeId] = {
    ...(defaultComponents ? { defaultComponents } : {}),
    previewUser
  }
  return scopeId
}

function unregisterPreviewScope(scopeId: string) {
  delete getPreviewModuleRegistry()[scopeId]
}

function getPreviewModuleRegistry(): PreviewModuleRegistry {
  const sharedSingletons = getSharedSingletons()
  const existingRegistry = sharedSingletons.get(previewModuleRegistryKey)
  if (existingRegistry) return existingRegistry

  const nextRegistry: PreviewModuleRegistry = {}
  sharedSingletons.set(previewModuleRegistryKey, nextRegistry)
  return nextRegistry
}

function isSafeExportName(name: string): boolean {
  return name !== 'default' && name !== '__esModule' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)
}

function createDocumentModuleError(
  message: string,
  origin: string,
  translation?: {
    translationKey: string
    translationHintKey?: string
    translationTitleKey?: string
    values?: Record<string, string | number>
  }
): LiteWikiPreviewCompileError {
  const error = new Error(message) as LiteWikiPreviewCompileError

  error.origin = origin
  error.reason = message
  if (translation) Object.assign(error, translation)
  return error
}

async function resolveComponentPreview(options: {
  compiledPreviewSource: string | null
  createRuntimeModuleUrl: (source: string, originPath?: string) => Promise<string>
  defaultExport: unknown
  hasParameters: boolean
  originPath: string
  previewSource: string
}): Promise<ResolvedComponentPreview> {
  const { compiledPreviewSource, createRuntimeModuleUrl, defaultExport, hasParameters, originPath, previewSource } =
    options
  const invalidPreviewNotice: Exclude<ComponentPreviewNotice, null> = {
    translationKey: '@lite-wiki/preview:componentPreviewInvalidMessage',
    translationTitleKey: '@lite-wiki/preview:componentPreviewInvalidTitle'
  }
  if (typeof defaultExport !== 'function') {
    return {
      mode: 'fallback',
      notice: null
    }
  }

  if (previewSource.trim() === '') {
    return {
      mode: 'fallback',
      notice: hasParameters
        ? {
          translationKey: '@lite-wiki/preview:componentPreviewMissingMessage',
          translationTitleKey: '@lite-wiki/preview:componentPreviewMissingTitle'
        }
        : null
    }
  }

  if (!compiledPreviewSource) {
    return {
      mode: 'fallback',
      notice: hasParameters ? invalidPreviewNotice : null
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
  if (isRecord(previewExport) && isRecord(previewExport.props)) {
    return {
      mode: 'props',
      notice: null,
      props: previewExport.props
    }
  }

  return {
    mode: 'fallback',
    notice: hasParameters ? invalidPreviewNotice : null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function toPreviewCompileEntity(entity: PreviewEntity): PreviewCompileEntity {
  return {
    contentType: entity.contentType,
    ...(entity.kind === 'component' ? { previewSource: entity.previewSource } : {}),
    path: entity.path,
    pool: entity.kind === 'component' ? 'components' : 'documents',
    source: entity.source,
    title: entity.title
  }
}
