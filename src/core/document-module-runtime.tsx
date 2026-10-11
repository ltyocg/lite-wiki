import {compile} from '@mdx-js/mdx'
import LiteWiki from 'lw://system/runtime/lite-wiki.js'
import type {ReactNode} from 'react'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import remarkGfm from 'remark-gfm'
import {collectModuleSpecifiers, resolveComponentDependencyPath, resolveLocalCssModuleFilePath, rewriteModuleSpecifiers} from '../features/wiki/lib/component-imports.ts'
import type {LiteWikiComponentPath, LiteWikiDocumentPath, LiteWikiLocalStylePath} from '../features/wiki/lib/wiki-paths.ts'
import type {LiteWikiDocumentContentType, LiteWikiUserComponentEntity, LiteWikiUserStyleEntity} from '../features/wiki/types.ts'
import i18n from './i18n.ts'
import {parseResourceUri} from './resources/resource-address.ts'
import {createLocalCssModuleSource} from './runtime-css-module.ts'
import {transpileJsxModule} from './runtime-jsx.ts'

const RUNTIME_IMPORT_SPECIFIER = 'lw://system/runtime/lite-wiki.js'
const previewModuleRegistryKeyDescription = 'lite-wiki.preview-module-registry'

type PreviewDocument = {
  contentType: LiteWikiDocumentContentType
  kind: 'document'
  path: LiteWikiDocumentPath
  source: string
  title: string
}

type PreviewComponent = Pick<
  LiteWikiUserComponentEntity,
  'contentType' | 'id' | 'kind' | 'path' | 'previewSource' | 'source' | 'title'
>
type PreviewEntity = PreviewDocument | PreviewComponent
type PreviewStyle = Pick<LiteWikiUserStyleEntity, 'contentType' | 'path' | 'source' | 'title'>

type DocumentRuntimeModule = {
  default?: unknown
  [key: string]: unknown
}

type CompiledPreviewModule = {
  dependencies: LiteWikiComponentPath[]
  source: string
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
    runtime: Record<string, unknown>
  }
>

type LiteWikiPreviewCompileError = Error & {
  hint?: string
  origin?: string
  reason?: string
  title?: string
}

let previewScopeCounter = 0

export async function compileEntityForPreview(options: {
  currentEntity: PreviewEntity
  userComponents: PreviewComponent[]
  userStyles: PreviewStyle[]
}): Promise<CompiledEntityPreviewModule> {
  const { currentEntity, userComponents, userStyles } = options
  const currentComponentPath = currentEntity.kind === 'component' ? currentEntity.path : undefined
  const componentMap = new Map<LiteWikiComponentPath, PreviewComponent>(
    userComponents.map((component) => [component.path, component]),
  )
  const styleMap = new Map<LiteWikiLocalStylePath, PreviewStyle>(userStyles.map((style) => [style.path, style]))
  const compiledModuleCache = new Map<LiteWikiComponentPath, Promise<CompiledPreviewModule>>()
  const moduleUrls = new Map<LiteWikiComponentPath, string>()
  const auxiliaryModuleUrls = new Map<string, string>()
  const scopeId = registerPreviewScope()
  let reactModuleUrl: string | null = null
  let jsxRuntimeModuleUrl: string | null = null
  let runtimeModuleUrl: string | null = null

  try {
    const compiledSource = await compileEntitySource(currentEntity)
    await Promise.all(
      collectComponentDependencies(compiledSource, currentComponentPath).map((dependency) =>
        ensureCompiledComponent(dependency, []),
      ),
    )
    reactModuleUrl = createImportableModuleUrl(createRegistryBackedModuleSource(scopeId, 'react', React))
    jsxRuntimeModuleUrl = createImportableModuleUrl(createRegistryBackedModuleSource(scopeId, 'jsxRuntime', jsxRuntime))
    runtimeModuleUrl = createImportableModuleUrl(createRegistryBackedModuleSource(scopeId, 'runtime', LiteWiki))
    const compiledRuntimeModuleUrl = await createRuntimeModuleUrl(compiledSource, currentComponentPath)

    try {
      const runtimeModule = (await import(compiledRuntimeModuleUrl)) as DocumentRuntimeModule
      let componentHasParameters: boolean | null = null
      let resolvedComponentPreview: ResolvedComponentPreview | null = null

      if (currentEntity.kind === 'component') {
        componentHasParameters = typeof runtimeModule.default === 'function' && runtimeModule.default.length > 0
        resolvedComponentPreview = await resolveComponentPreview({
          contentType: currentEntity.contentType,
          createRuntimeModuleUrl,
          defaultExport: runtimeModule.default,
          hasParameters: componentHasParameters,
          originPath: currentEntity.path,
          previewSource: currentEntity.previewSource,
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
    if (runtimeModuleUrl) URL.revokeObjectURL(runtimeModuleUrl)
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
  ): Promise<CompiledPreviewModule> {
    if (stack.includes(path)) {
      throw createDocumentModuleError(
        `暂不支持循环组件导入：${[...stack, path].join(' -> ')}`,
        'lite-wiki:component-import',
      )
    }

    const existingPromise = compiledModuleCache.get(path)
    if (existingPromise) return existingPromise

    const nextPromise = (async () => {
      const component = componentMap.get(path)
      if (!component) {
        throw createDocumentModuleError(`未找到可导入的组件“${path}”。`, 'lite-wiki:component-import')
      }

      const compiledModule = await compileComponentToEsm(component)
      await Promise.all(
        compiledModule.dependencies.map((dependency) => ensureCompiledComponent(dependency, [...stack, path])),
      )
      return compiledModule
    })()

    compiledModuleCache.set(path, nextPromise)
    return nextPromise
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
          [RUNTIME_IMPORT_SPECIFIER, runtimeModuleUrl ?? ''],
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
      const styleFile = styleMap.get(localCssModuleFilePath)
      const file = styleFile
        ? {
            text: styleFile.source,
            type: styleFile.contentType,
          }
        : LiteWiki.getFile(localCssModuleFilePath)
      if (!file) {
        throw createDocumentModuleError(
          `未找到可导入的 CSS Module“${localCssModuleFilePath}”。`,
          'lite-wiki:preview-import',
        )
      }
      if (file.type !== 'text/css') {
        throw createDocumentModuleError(
          `本地 CSS Module 不是有效的 CSS 文件：${localCssModuleFilePath}`,
          'lite-wiki:preview-import',
        )
      }
      return createAuxiliaryModuleUrl(
        localCssModuleFilePath,
        createLocalCssModuleSource(file.text, localCssModuleFilePath),
      )
    }
    if (isVarFileSpecifier(specifier)) {
      return createAuxiliaryModuleUrl(specifier, createVarModuleSource(specifier))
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

async function compileEntitySource(entity: PreviewEntity): Promise<string> {
  if (entity.kind === 'component') {
    const source = compileComponentSource(entity)
    validateSupportedImports(source, 'lite-wiki:component-import', entity.path)
    return source
  }

  const source = String(
    await compile(entity.source, {
      format: entity.contentType === 'text/markdown' ? 'md' : 'mdx',
      jsx: false,
      outputFormat: 'program',
      remarkPlugins: [remarkGfm],
    }),
  )

  validateSupportedImports(source, 'lite-wiki:document-import')
  return source
}

async function compileComponentToEsm(component: PreviewComponent): Promise<CompiledPreviewModule> {
  const source = compileComponentSource(component)
  const dependencies = collectComponentDependencies(source, component.path)
  validateSupportedImports(source, 'lite-wiki:component-import', component.path)

  return {
    dependencies,
    source,
  }
}

function compileComponentSource(component: PreviewComponent): string {
  validateJsxModuleSource(component.source)
  return transpileJsxModule(component.source, {
    fileName: component.id,
    typescript: component.contentType === 'text/tsx',
  })
}

function compileComponentPreviewSource(component: PreviewComponent): string {
  validatePreviewModuleSource(component.previewSource)
  return transpileJsxModule(component.previewSource, {
    fileName: `${component.id}.preview`,
    typescript: component.contentType === 'text/tsx',
  })
}

function collectComponentDependencies(source: string, originPath?: LiteWikiComponentPath): LiteWikiComponentPath[] {
  return collectModuleSpecifiers(source)
    .map((specifier) => resolveComponentDependencyPath(specifier, originPath))
    .filter((path): path is LiteWikiComponentPath => Boolean(path))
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

function validateSupportedImports(source: string, origin: string, originPath?: LiteWikiComponentPath) {
  for (const specifier of collectModuleSpecifiers(source)) {
    if (!isSupportedSpecifier(specifier, originPath)) {
      throw createDocumentModuleError(`不支持的模块导入：${specifier}`, origin)
    }
  }
}

function isSupportedSpecifier(specifier: string, originPath?: LiteWikiComponentPath): boolean {
  return (
    specifier === RUNTIME_IMPORT_SPECIFIER ||
    specifier === 'react' ||
    specifier === 'react/jsx-runtime' ||
    resolveComponentDependencyPath(specifier, originPath) !== null ||
    resolveLocalCssModuleFilePath(specifier, originPath) !== null ||
    isVarFileSpecifier(specifier)
  )
}

function isVarFileSpecifier(specifier: string): boolean {
  return parseResourceUri(specifier)?.kind === 'variable'
}

function createVarModuleSource(specifier: string): string {
  const resource = parseResourceUri(specifier)
  if (!resource || resource.kind !== 'variable') {
    throw createDocumentModuleError(`不是有效的变量资源地址：${specifier}`, 'lite-wiki:var-import')
  }

  const file = LiteWiki.getFile(`lw://variable/${resource.path}`)
  if (!file) {
    throw createDocumentModuleError(`未找到可导入的变量文件“${specifier}”。`, 'lite-wiki:var-import')
  }

  if (file.type === 'application/json' || specifier.endsWith('.json')) {
    try {
      return `export default ${JSON.stringify(JSON.parse(file.text))}`
    } catch (error) {
      throw createDocumentModuleError(
        `变量文件 ${specifier} 不是有效的 JSON：${error instanceof Error ? error.message : String(error)}`,
        'lite-wiki:var-import',
      )
    }
  }
  return `export default ${JSON.stringify(file.text)}`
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
    runtime: LiteWiki,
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
  contentType: PreviewComponent['contentType']
  createRuntimeModuleUrl: (source: string, originPath?: LiteWikiComponentPath) => Promise<string>
  defaultExport: unknown
  hasParameters: boolean
  originPath: LiteWikiComponentPath
  previewSource: string
}): Promise<ResolvedComponentPreview> {
  const { createRuntimeModuleUrl, defaultExport, hasParameters, originPath, previewSource } = options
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

  const compiledPreviewSource = compileComponentPreviewSource({
    contentType: options.contentType,
    id: originPath.slice('lw://component/'.length),
    kind: 'component',
    path: originPath,
    previewSource,
    source: '',
    title: originPath,
  })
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

function validatePreviewModuleSource(source: string) {
  if (!hasDefaultExport(source)) {
    const error = createDocumentModuleError(
      i18n.t('componentPreviewDefaultExportRequiredMessage'),
      'lite-wiki:component-preview',
    )
    error.hint = i18n.t('componentPreviewDefaultExportRequiredHint')
    error.title = i18n.t('componentPreviewDefaultExportRequiredTitle')
    throw error
  }

  if (hasUnsupportedNamedExport(source)) {
    const error = createDocumentModuleError(
      i18n.t('componentPreviewNamedExportUnsupportedMessage'),
      'lite-wiki:component-preview',
    )
    error.hint = i18n.t('componentPreviewDefaultExportRequiredHint')
    error.title = i18n.t('componentPreviewDefaultExportRequiredTitle')
    throw error
  }
}

function validateJsxModuleSource(source: string) {
  if (!hasDefaultExport(source)) {
    const error = createDocumentModuleError(i18n.t('jsxDefaultExportRequiredMessage'), 'lite-wiki:jsx-module')
    error.hint = i18n.t('jsxDefaultExportRequiredHint')
    error.title = i18n.t('jsxDefaultExportRequiredTitle')
    throw error
  }

  if (hasUnsupportedNamedExport(source)) {
    const error = createDocumentModuleError(i18n.t('jsxNamedExportUnsupportedMessage'), 'lite-wiki:jsx-module')
    error.hint = i18n.t('jsxDefaultExportRequiredHint')
    error.title = i18n.t('jsxDefaultExportRequiredTitle')
    throw error
  }
}

function hasDefaultExport(source: string): boolean {
  return /(^|[\n\r;])\s*export\s+default\b/.test(source)
}

function hasUnsupportedNamedExport(source: string): boolean {
  return /(^|[\n\r;])\s*export\s+(?!default\b)/.test(source)
}
