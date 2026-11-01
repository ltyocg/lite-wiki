import type { DependencyResourceBundle, StoreReader } from '@lite-wiki/core'
import { getCssModuleRuntime } from '@lite-wiki/css-modules/api'
import { createReactModuleSupply, type ReactModuleSupply } from '@lite-wiki/react/module-supply'
import {
  defineSharedObjectKey,
  getGlobalSharedObjectRegistry,
  isTextMimeType,
  runtimeGlobalSymbolDescription
} from '@lite-wiki/runtime'
import type {
  LiteWikiDocumentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity
} from '@lite-wiki/wiki-domain/helpers'
import {
  isRelativeImportSpecifier,
  type ModuleRequest,
  parseLiteWikiBundleResourceSpecifier,
  readComponentResourceRecord,
  readStyleResourceRecord,
  readWorkspaceDocuments,
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath,
  rewriteModuleRequests
} from '@lite-wiki/wiki-domain/helpers'
import type { ReactNode } from 'react'
import * as React from 'react'
import { createPreviewEngine } from './preview-engine.ts'
import { collectPreviewRuntimeDependencies, createPreviewModuleRequestKey } from './preview-module-resolution.ts'
import type { PreviewProviderOptions } from './preview-provider.ts'
import type { PreviewCompileEntity, PreviewModuleDependency } from './preview-types.ts'
import { resolvePublicRuntimeModuleId } from './public-runtime-modules.ts'
import * as previewUser from './user.ts'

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
    defaultComponents?: Record<string, unknown>
    previewUser: Record<string, unknown>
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
  /** 渲染层注入的 MDX 组件；被导入文档经共享注册表读取作为默认 components。 */
  mdxComponents?: Record<string, unknown>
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
    const compileResult = await previewEngine.compile(
      {
        components: availableComponents.map(toPreviewCompileEntity),
        currentEntity: toPreviewCompileEntity(currentEntity),
        documents: availableDocuments.map(toPreviewCompileEntity),
        modules: listRuntimeModuleResources(resourceStore),
        styles: availableStyles.map((style) => ({ path: style.path, text: style.source, type: style.contentType }))
      },
      { signal: options.signal }
    )
    dependencies.signal?.throwIfAborted()
    const compiledModuleCache = new Map<string, { dependencies: PreviewModuleDependency[]; source: string }>(
      Object.entries(compileResult.components).map(([path, module]) => [
        path,
        {
          dependencies: module.dependencies,
          source: module.source
        }
      ])
    )
    const compiledDocuments = compileResult.documents
    const moduleUrls = new Map<string, string>()
    const documentUrls = new Map<string, string>()
    const documentInnerUrls = new Map<string, string>()
    const runtimeModuleUrls = new Map<string, string>()
    const resolvingRuntimeModules = new Set<string>()
    const auxiliaryModuleUrls = new Map<string, string>()
    const scopeId = registerPreviewScope(options.mdxComponents)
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

    async function ensureCompiledComponent(
      path: string,
      stack: string[]
    ): Promise<{ dependencies: PreviewModuleDependency[]; source: string }> {
      if (stack.includes(path)) {
        throw createDocumentModuleError(
          `暂不支持循环组件导入：${[...stack, path].join(' -> ')}`,
          'lite-wiki:component-import'
        )
      }

      const existingPromise = compiledModuleCache.get(path)
      if (existingPromise) return existingPromise

      throw createDocumentModuleError(`未找到可导入的组件“${path}”。`, 'lite-wiki:component-import')
    }

    async function createComponentModuleUrl(path: string): Promise<string> {
      const existingUrl = moduleUrls.get(path)
      if (existingUrl) return existingUrl

      const compiledModule = await ensureCompiledComponent(path, [])
      const nextUrl = await createRuntimeModuleUrl(compiledModule.source, path)
      moduleUrls.set(path, nextUrl)
      return nextUrl
    }

    async function createDocumentModuleUrl(path: string): Promise<string> {
      const existingUrl = documentUrls.get(path)
      if (existingUrl) return existingUrl

      const compiled = compiledDocuments[path]
      if (!compiled) {
        throw createDocumentModuleError(`未找到可导入的文档“${path}”。`, 'lite-wiki:document-import')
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
            request.attributes.bundle !== undefined ||
            parseLiteWikiBundleResourceSpecifier(request.specifier) !== null
          ) {
            return dependencyUrls.get(createPreviewModuleRequestKey(request)) ?? null
          }
          if (request.specifier === 'react') return reactSupply?.reactModuleUrl ?? null
          if (request.specifier === 'react/jsx-runtime') return reactSupply?.jsxRuntimeModuleUrl ?? null
          return dependencyUrls.get(createPreviewModuleRequestKey(request)) ?? null
        },
        { removeAttribute: (request) => (request.attributes.type === 'text' ? 'type' : 'bundle') }
      )
      return createImportableModuleUrl(rewrittenSource)
    }

    async function resolveDependencyModuleUrl(request: ModuleRequest, originPath?: string): Promise<string> {
      const specifier = request.specifier
      const bundleResource = parseLiteWikiBundleResourceSpecifier(specifier)
      if (bundleResource !== null) {
        if (bundleResource.bundle === 'documents') {
          return createDocumentModuleUrl(bundleResource.resourceId)
        }
        if (compiledModuleCache.has(bundleResource.resourceId)) {
          return createComponentModuleUrl(bundleResource.resourceId)
        }
        const directStyle = compileResult.styles[bundleResource.resourceId]
        if (directStyle) return createAuxiliaryModuleUrl(bundleResource.resourceId, directStyle.source)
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
            'lite-wiki:preview-import'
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
          throw createDocumentModuleError(`运行时模块存在循环依赖：${runtimeModule.id}`, 'lite-wiki:preview-import')
        }
        if (!isTextMimeType(runtimeModule.content.mimeType)) {
          throw createDocumentModuleError(`运行时模块不是文本资源：${runtimeModule.id}`, 'lite-wiki:preview-import')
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
      throw createDocumentModuleError(`不支持的模块导入：${specifier}`, 'lite-wiki:preview-import')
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
  if (request.attributes.bundle !== undefined) return false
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

function createImportableModuleUrl(source: string): string {
  return URL.createObjectURL(new Blob([source], { type: 'application/javascript' }))
}

/** 被导入文档的包装模块：从共享注册表读取本编译作用域的默认 components，透传其余 props。 */
function createImportedDocumentModuleSource(scopeId: string, innerModuleUrl: string): string {
  return `import __liteWikiDocument from ${JSON.stringify(innerModuleUrl)}
const runtime = globalThis[Symbol.for(${JSON.stringify(runtimeGlobalSymbolDescription)})]
const sharedObjects = runtime.getGlobalSharedObjectRegistry()
const registry = sharedObjects.get(${JSON.stringify(previewModuleRegistryKeyDescription)}) ?? {}
const scope = registry[${JSON.stringify(scopeId)}]
if (!scope) throw new Error('未找到 LiteWiki 预览模块作用域。')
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
const sharedObjects = runtime.getGlobalSharedObjectRegistry()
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
  createRuntimeModuleUrl: (source: string, originPath?: string) => Promise<string>
  defaultExport: unknown
  hasParameters: boolean
  originPath: string
  previewSource: string
}): Promise<ResolvedComponentPreview> {
  const { compiledPreviewSource, createRuntimeModuleUrl, defaultExport, hasParameters, originPath, previewSource } =
    options
  if (typeof defaultExport !== 'function') {
    return {
      mode: 'fallback',
      notice: null
    }
  }

  if (previewSource.trim() === '') {
    return {
      mode: 'fallback',
      notice: hasParameters ? { reason: 'missing' } : null
    }
  }

  if (!compiledPreviewSource) {
    return {
      mode: 'fallback',
      notice: hasParameters ? { reason: 'invalid' } : null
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
      notice: hasParameters ? { reason: 'invalid' } : null
    }
  }

  return {
    mode: 'props',
    notice: null,
    props: previewDefinition.props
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
    props: previewExport.props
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
    ...(entity.kind === 'component' ? { previewSource: entity.previewSource } : {}),
    kind: entity.kind,
    path: entity.path,
    source: entity.source,
    title: entity.title
  }
}
