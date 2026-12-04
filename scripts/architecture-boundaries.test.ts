import * as ts from '@typescript/typescript6'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { loadPluginPackageSync } from '../tools/plugin-cli/src/plugin-package.ts'

const scriptsDirectory = path.dirname(fileURLToPath(import.meta.url))
const repositoryRoot = path.resolve(scriptsDirectory, '..')
const sourceRoots = ['packages', 'plugins', 'apps/server/src', 'tools'].map((root) => path.join(repositoryRoot, root))

const bootSnapshotNames = new Set([
  'RuntimeResource',
  'RuntimeResourceContent',
  'RuntimeResourceBundle',
  'RuntimeStoreItem',
  'RuntimeStoreItems',
  'isRuntimeResourceBundle'
])

type BoundaryViolation = {
  from: string
  message: string
  specifier: string
  to?: string
}

type BoundaryRule = {
  forbiddenExternal?: (specifier: string) => boolean
  forbiddenTargets?: readonly string[]
  name: string
  sourcePrefixes: readonly string[]
}

const boundaryRules: readonly BoundaryRule[] = [
  {
    name: '服务端宿主不得进入平台包和浏览器插件',
    sourcePrefixes: ['packages/', 'plugins/'],
    forbiddenTargets: ['apps/server/'],
    forbiddenExternal: (specifier) => specifier === '@lite-wiki/server' || specifier.startsWith('@lite-wiki/server/')
  },
  {
    name: 'DOM 模拟库只用于 Build Host 和测试，不得进入浏览器运行时',
    sourcePrefixes: ['packages/', 'plugins/'],
    forbiddenExternal: (specifier) => /^(?:jsdom|happy-dom|linkedom)(?:\/|$)/.test(specifier)
  },
  {
    name: 'Boot 与 Core 必须通过 Runtime Bridge 解耦',
    sourcePrefixes: ['packages/boot/src/'],
    forbiddenExternal: (specifier) => specifier === '@lite-wiki/core' || specifier.startsWith('@lite-wiki/core/')
  },
  {
    name: 'Runtime 不得依赖 Boot、Core、插件或构建脚本',
    sourcePrefixes: ['packages/runtime/src/'],
    forbiddenTargets: ['packages/boot/src/', 'packages/core/src/', 'plugins/', 'scripts/'],
    forbiddenExternal: (specifier) =>
      specifier.startsWith('@lite-wiki/') &&
      specifier !== '@lite-wiki/runtime' &&
      !specifier.startsWith('@lite-wiki/runtime/')
  },
  {
    name: 'Core 不得依赖 Boot、插件或构建脚本',
    sourcePrefixes: ['packages/core/src/'],
    forbiddenExternal: (specifier) =>
      (specifier.startsWith('@lite-wiki/') && specifier !== '@lite-wiki/core' && specifier !== '@lite-wiki/runtime') ||
      specifier === '@lite-wiki/boot' ||
      specifier.startsWith('@lite-wiki/boot/'),
    forbiddenTargets: ['packages/boot/src/', 'plugins/', 'scripts/']
  },
  {
    name: 'Core 与 Runtime 不得依赖 React 或其刷新插桩',
    sourcePrefixes: ['packages/core/src/', 'packages/runtime/src/'],
    forbiddenTargets: ['plugins/react/'],
    forbiddenExternal: (specifier) => /^(?:react(?:-[^/]+)?|@lite-wiki\/react)(?:\/|$)/.test(specifier)
  },
  {
    name: 'Wiki Domain 不得反向依赖页面、宿主和 Wiki UI',
    sourcePrefixes: ['plugins/wiki-domain/src/'],
    forbiddenTargets: ['plugins/wiki-ui/src/', 'scripts/']
  },
  {
    name: '插件不能直接导入 Core 源码',
    sourcePrefixes: ['plugins/'],
    forbiddenTargets: ['packages/core/src/']
  },
  {
    name: 'MDX 编译插件不得反向依赖页面或构建脚本',
    sourcePrefixes: ['plugins/mdx/src/'],
    forbiddenTargets: ['plugins/wiki-ui/src/', 'scripts/']
  },
  {
    name: '内容编译 handler 不得反向依赖页面 UI',
    sourcePrefixes: ['plugins/react/src/', 'plugins/css-modules/src/'],
    forbiddenTargets: ['plugins/wiki-ui/src/']
  }
]

test('架构依赖边界：运行时代码的模块导入约束', async () => {
  // 测试文件与 scripts/ 一样不受运行时依赖边界约束：
  // 它们不进入插件构建的模块闭包，也不得声明为包 exports。
  const isTestScopeFile = (filePath: string): boolean => /\.test\.tsx?$/.test(filePath)

  const sourceFiles = (await Promise.all(sourceRoots.map((sourceRoot) => listSourceFiles(sourceRoot))))
    .flat()
    .filter((filePath) => !isTestScopeFile(filePath))
  const sourceFileSet = new Set(sourceFiles)
  const violations: BoundaryViolation[] = []
  const corePackage = JSON.parse(await readFile(path.join(repositoryRoot, 'packages/core/package.json'), 'utf8')) as {
    name: string
    exports: Record<string, unknown>
  }
  const coreExports = new Set(Object.keys(corePackage.exports).map((subpath) => corePackage.name + subpath.slice(1)))
  const pluginPackages = (await readdir(path.join(repositoryRoot, 'plugins'), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry): PluginPackage => {
      const pkg = loadPluginPackageSync(path.join(repositoryRoot, 'plugins', entry.name), repositoryRoot)
      return {
        root: pkg.directory,
        id: pkg.manifest.id,
        exports: pkg.packageJson.exports ?? {},
        buildEntry: pkg.buildEntry
      }
    })
  const pluginById = new Map(pluginPackages.map((pkg) => [pkg.id, pkg]))

  for (const filePath of sourceFiles) {
    const relativeFrom = toRepositoryPath(filePath)
    const owner = pluginPackages.find((pkg) => filePath.startsWith(pkg.root + path.sep))
    const source = await readFile(filePath, 'utf8')
    const sourceFile = ts.createSourceFile(
      filePath,
      source,
      ts.ScriptTarget.Latest,
      true,
      filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    )

    if (!relativeFrom.startsWith('packages/boot/src/')) {
      for (const name of collectBootSnapshotNames(sourceFile)) {
        violations.push({
          from: relativeFrom,
          message: '启动快照类型、Bundle 展开和版本选择只属于 Boot',
          specifier: name
        })
      }
    }

    for (const specifier of collectModuleSpecifiers(sourceFile)) {
      if (
        owner &&
        filePath !== owner.buildEntry &&
        (specifier === '@lite-wiki/plugin-cli' || specifier.startsWith('node:'))
      ) {
        violations.push({ from: relativeFrom, specifier, message: 'Build Host 能力不能进入浏览器插件实现' })
      }
      const packageId = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]
      if (owner && packageId === corePackage.name && !coreExports.has(specifier)) {
        violations.push({ from: relativeFrom, specifier, message: '插件只能通过 Core 明确公开的入口访问 Core' })
      }
      const targetPlugin = pluginById.get(packageId)
      if (owner && targetPlugin && targetPlugin.id !== owner.id) {
        const subpath = specifier === packageId ? '.' : '.' + specifier.slice(packageId.length)
        if (!Object.hasOwn(targetPlugin.exports, subpath))
          violations.push({ from: relativeFrom, specifier, message: '跨插件导入必须使用明确公开的 API' })
      }
      const targetPath = resolveSourceTarget(filePath, specifier, sourceFileSet, pluginById)
      for (const rule of boundaryRules) {
        if (!rule.sourcePrefixes.some((prefix) => relativeFrom.startsWith(prefix))) continue

        if (targetPath) {
          const relativeTo = toRepositoryPath(targetPath)
          const forbidden = rule.forbiddenTargets?.some((prefix) => matchesPathPrefix(relativeTo, prefix)) ?? false
          if (!forbidden) continue

          violations.push({
            from: relativeFrom,
            message: `${rule.name}：命中了禁止依赖目录`,
            specifier,
            to: relativeTo
          })
          continue
        }

        if (rule.forbiddenExternal?.(specifier)) {
          violations.push({
            from: relativeFrom,
            message: `${rule.name}：命中了禁止的外部运行时依赖`,
            specifier
          })
        }
      }
    }
  }

  expect(violations, formatViolations(violations)).toStrictEqual([])
})

async function listSourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await listSourceFiles(entryPath)))
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
      files.push(path.resolve(entryPath))
    }
  }
  return files.toSorted()
}

function collectModuleSpecifiers(sourceFile: ts.SourceFile): string[] {
  const specifiers: string[] = []
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text)
    }

    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text)
    }

    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return specifiers
}

function collectBootSnapshotNames(sourceFile: ts.SourceFile): string[] {
  const names = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && bootSnapshotNames.has(node.text)) names.add(node.text)
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return [...names]
}

type PluginPackage = {
  root: string
  id: string
  exports: Record<string, unknown>
  buildEntry?: string
}

function resolveSourceTarget(
  fromPath: string,
  specifier: string,
  sourceFileSet: ReadonlySet<string>,
  pluginById: ReadonlyMap<string, PluginPackage>
): string | null {
  let candidate: string
  if (specifier.startsWith('.')) {
    candidate = path.resolve(path.dirname(fromPath), specifier)
  } else if (specifier.startsWith('$:/core/')) {
    candidate = path.join(repositoryRoot, specifier.slice('$:/core/'.length))
  } else {
    const packageId = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]
    const pkg = pluginById.get(packageId)
    const exported = pkg?.exports[specifier === packageId ? '.' : '.' + specifier.slice(packageId.length)]
    if (!pkg || typeof exported !== 'string') return null
    candidate = path.resolve(pkg.root, exported)
  }

  const candidates = [candidate]
  if (!path.extname(candidate)) candidates.push(`${candidate}.ts`, `${candidate}.tsx`)
  for (const candidatePath of candidates) {
    const resolved = path.resolve(candidatePath)
    if (sourceFileSet.has(resolved)) return resolved
  }
  return null
}

function toRepositoryPath(filePath: string): string {
  return path.relative(repositoryRoot, filePath).split(path.sep).join('/')
}

function matchesPathPrefix(filePath: string, prefix: string): boolean {
  return filePath === prefix || filePath.startsWith(prefix)
}

function formatViolations(items: readonly BoundaryViolation[]): string {
  if (items.length === 0) return ''
  return items
    .map((item) => {
      const target = item.to ? ` → ${item.to}` : ''
      return `${item.from} [${item.specifier}]${target}\n  ${item.message}`
    })
    .join('\n')
}
