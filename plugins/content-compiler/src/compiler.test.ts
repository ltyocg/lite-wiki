import {
  type ContentModule,
  type ContentModuleSourceRequest,
  definePluginContentModules
} from '@lite-wiki/core/content-modules'
import { expect, test, vi } from 'vitest'
import {
  compileContentRequest,
  type ContentCompileRequest,
  createContentCompilerCache,
  serializeContentDiagnostic
} from './compiler.ts'

test('预览诊断保留错误与翻译信息，过滤空字段和不支持的插值', () => {
  const error = Object.assign(new Error('编译失败'), {
    line: 3,
    column: 5,
    origin: 'Button.tsx',
    hint: '',
    title: '错误',
    translationKey: '@lite-wiki/content-compiler:test',
    values: { path: 'Button.tsx', count: 2, ignored: {} }
  })
  expect(serializeContentDiagnostic(error)).toEqual({
    message: '编译失败',
    line: 3,
    column: 5,
    origin: 'Button.tsx',
    title: '错误',
    translationKey: '@lite-wiki/content-compiler:test',
    values: { path: 'Button.tsx', count: 2 }
  })
  expect(serializeContentDiagnostic({ message: '错误', line: 0, hint: '', values: { ignored: {} } })).toEqual({
    message: '错误'
  })
  expect(serializeContentDiagnostic('失败')).toEqual({ message: '失败' })
})

const root = '$:/fixture/root.js'
const firstId = '$:/articles/by-id/1.js'
const secondId = '$:/articles/by-id/2.js'
const baseRequest: ContentCompileRequest = {
  entry: { provider: 'entry', id: root },
  contentModules: { entry: '$:/plugins/entry/content-modules.js', articles: '$:/plugins/articles/content-modules.js' },
  hostModules: [],
  runtimeModules: [],
  runtimeAliases: []
}
const js = (id: string, source: string): ContentModule => ({ id, contentType: 'text/javascript', source })

test('同一函数处理入口或导入；命名导入和快照由各提供者解释，转译缓存不缓存寻址', async () => {
  const source = [
    `import article from '标题' with { resolver: 'notes' }`,
    `import css from './theme.css' with { type: 'css' }`,
    `export const later = () => import('标题', { with: { resolver: 'notes' } })`,
    'export default article'
  ].join('\n')
  const provideEntry = vi.fn(({ importer }: ContentModuleSourceRequest, _snapshot: unknown) =>
    importer ? null : js(root, source)
  )
  const provideArticle = vi.fn((request: ContentModuleSourceRequest, id: string) =>
    request.attributes.resolver === 'notes' ? js(id, `export default ${JSON.stringify(id)}`) : null
  )
  const entry = definePluginContentModules((request, snapshot) =>
    request.kind === 'module' ? provideEntry(request, snapshot) : null
  )
  const articles = definePluginContentModules((request, id: string) =>
    request.kind === 'module' ? provideArticle(request, id) : null
  )
  const cache = createContentCompilerCache()
  const compile = (id: string) =>
    compileContentRequest(
      { ...baseRequest, snapshots: { articles: id } },
      {
        cache,
        loadContentModules: (moduleId) => (moduleId === baseRequest.contentModules.entry ? entry : articles)
      }
    )
  const first = await compile(firstId)
  const second = await compile(secondId)
  expect(provideEntry.mock.calls[0]).toEqual([{ kind: 'module', specifier: root, attributes: {} }, undefined])
  const articleRequest = {
    kind: 'module',
    specifier: '标题',
    importer: baseRequest.entry,
    attributes: { resolver: 'notes' }
  }
  expect(provideArticle.mock.calls).toEqual([
    [articleRequest, firstId],
    [articleRequest, firstId],
    [articleRequest, secondId],
    [articleRequest, secondId]
  ])
  expect(first.cache.misses).toBe(2)
  expect(first.modules[root].dependencies).toEqual([firstId])
  expect(second.modules[root].dependencies).toEqual([secondId])
  expect(second.modules[root].source).toContain(`import('${secondId}')`)
  expect(second.modules[root].source).not.toContain('resolver')
  expect(second.modules[root].source).toContain("import css from './theme.css' with { type: 'css' }")
  expect(second.cache.hits).toBeGreaterThan(0)
})

test('显式选择器未被处理时，即使存在同名 Runtime 别名也报错', async () => {
  const entry = definePluginContentModules((request) =>
    request.kind === 'module' && !request.importer
      ? js(root, `import v from 'title' with { resolver: 'unknown' }; export default v`)
      : null
  )
  await expect(
    compileContentRequest(
      { ...baseRequest, runtimeAliases: ['title'] },
      {
        loadContentModules: () => entry
      }
    )
  ).rejects.toMatchObject({
    translationKey: '@lite-wiki/content-compiler:unresolvedContentImport',
    values: { specifier: 'title', resolver: 'unknown' }
  })
})

test('多个提供者处理同一请求时报冲突，不按插件顺序选第一个', async () => {
  const entry = definePluginContentModules((request) => {
    if (request.kind !== 'module') return null
    return request.importer ? js(firstId, 'export default 2') : js(root, `import v from 'shared'; export default v`)
  })
  const articles = definePluginContentModules(() => js(secondId, 'export default 3'))
  await expect(
    compileContentRequest(baseRequest, {
      loadContentModules: (moduleId) => (moduleId === baseRequest.contentModules.entry ? entry : articles)
    })
  ).rejects.toMatchObject({
    translationKey: '@lite-wiki/content-compiler:contentModuleImportConflict',
    values: { specifier: 'shared', providers: 'articles, entry' }
  })
})

test('同一运行时模块 ID 不能由不同提供者在同一依赖图中占用', async () => {
  const entry = definePluginContentModules((request) => {
    if (request.kind !== 'module') return null
    const { importer, attributes } = request
    return !importer
      ? js(root, `import 'relative'; import 'named' with { resolver: 'notes' }; export default 1`)
      : attributes.resolver
        ? null
        : js(firstId, 'export default 2')
  })
  const articles = definePluginContentModules((request) =>
    request.kind === 'module' && request.attributes.resolver === 'notes' ? js(firstId, 'export default 3') : null
  )
  await expect(
    compileContentRequest(baseRequest, {
      loadContentModules: (moduleId) => (moduleId === baseRequest.contentModules.entry ? entry : articles)
    })
  ).rejects.toThrow(/Duplicate content module ID/)
})

const customType = 'text/x-fixture'
const typedEntry = { ...js(root, 'hello'), contentType: customType }

test('同一个函数可提供模块和编译器；编译缓存区分编译函数', async () => {
  const first = vi.fn((source: string) => `export default ${JSON.stringify(source)}`)
  const second = vi.fn(() => 'export default 2')
  const provide = definePluginContentModules((request, useSecond: boolean) => {
    if (request.kind === 'module') return request.importer ? null : typedEntry
    return request.contentType === customType ? (useSecond ? second : first) : null
  })
  const cache = createContentCompilerCache()
  const compile = (useSecond: boolean) =>
    compileContentRequest(
      {
        ...baseRequest,
        contentModules: { entry: baseRequest.contentModules.entry },
        snapshots: { entry: useSecond }
      },
      { cache, loadContentModules: () => provide }
    )
  expect((await compile(false)).modules[root].source).toBe('export default "hello"')
  expect((await compile(false)).cache.hits).toBe(1)
  expect(first).toHaveBeenCalledTimes(1)
  expect((await compile(true)).modules[root].source).toBe('export default 2')
  expect(second).toHaveBeenCalledTimes(1)
})

test('同一内容类型可按编译路径选择不同编译器', async () => {
  const styles = new Map([
    ['scoped', { id: firstId, path: 'ui/Panel.module.css', contentType: 'text/css', source: '.root {}' }],
    ['global', { id: secondId, path: 'theme.css', contentType: 'text/css', source: '.root {}' }]
  ])
  const provide = definePluginContentModules((request) => {
    if (request.kind === 'module') {
      return request.importer ? (styles.get(request.specifier) ?? null) : js(root, `import 'scoped'; import 'global'`)
    }
    if (request.contentType !== 'text/css') return null
    if (request.path === 'ui/Panel.module.css') return () => 'export default "scoped"'
    if (request.path === 'theme.css') return () => 'export default "global"'
    return null
  })
  const result = await compileContentRequest(
    { ...baseRequest, contentModules: { entry: baseRequest.contentModules.entry } },
    { loadContentModules: () => provide }
  )
  expect(result.modules[firstId].source).toBe('export default "scoped"')
  expect(result.modules[secondId].source).toBe('export default "global"')
})

test('编译前检查每个模块是否有且仅有一个编译器', async () => {
  const compile = vi.fn(() => 'export default 1')
  const entry = definePluginContentModules((request, claim: boolean) =>
    request.kind === 'module' ? typedEntry : claim ? compile : null
  )
  const articles = definePluginContentModules((request, claim: boolean) =>
    request.kind === 'compiler' && claim ? compile : null
  )
  const preview = (claim: boolean) =>
    compileContentRequest(
      {
        ...baseRequest,
        snapshots: { entry: claim, articles: claim }
      },
      { loadContentModules: (id) => (id === baseRequest.contentModules.entry ? entry : articles) }
    )
  await expect(preview(false)).rejects.toMatchObject({
    translationKey: '@lite-wiki/content-compiler:contentHandlerMissing',
    values: { contentType: customType, path: root }
  })
  await expect(preview(true)).rejects.toMatchObject({
    translationKey: '@lite-wiki/content-compiler:contentModuleCompilerConflict',
    values: { contentType: customType, path: root, providers: 'articles, entry' }
  })
  expect(compile).not.toHaveBeenCalled()
})
