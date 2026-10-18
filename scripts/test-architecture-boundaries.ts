import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as ts from 'typescript'

const scriptsDirectory = path.dirname(fileURLToPath(import.meta.url))
const repositoryRoot = path.resolve(scriptsDirectory, '..')
const sourceRoots = [path.join(repositoryRoot, 'packages'), path.join(repositoryRoot, 'plugins')]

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
    name: 'Boot 与 Core 必须通过 Runtime Bridge 解耦',
    sourcePrefixes: ['packages/boot/src/'],
    forbiddenExternal: (specifier) => specifier === '@lite-wiki/core' || specifier.startsWith('@lite-wiki/core/'),
    forbiddenTargets: ['packages/core/src/'],
  },
  {
    name: 'Core 不得反向依赖 Boot',
    sourcePrefixes: ['packages/core/src/'],
    forbiddenExternal: (specifier) => specifier === '@lite-wiki/boot' || specifier.startsWith('@lite-wiki/boot/'),
    forbiddenTargets: ['packages/boot/src/'],
  },
  {
    name: 'Kernel 不得依赖应用层或平台运行时',
    sourcePrefixes: ['packages/core/src/kernel/'],
    forbiddenExternal: (specifier) =>
      specifier.startsWith('node:') ||
      specifier === 'react' ||
      specifier.startsWith('react/') ||
      specifier === 'react-dom' ||
      specifier.startsWith('react-dom/'),
    forbiddenTargets: [
      'packages/core/src/platform/',
      'plugins/wiki-domain/src/',
      'plugins/preview/src/',
      'plugins/workspace-ui/src/',
      'scripts/',
    ],
  },
  {
    name: 'Wiki Domain 不得反向依赖页面、宿主和 Workspace UI',
    sourcePrefixes: ['plugins/wiki-domain/src/'],
    forbiddenTargets: ['packages/core/src/platform/', 'plugins/preview/src/', 'plugins/workspace-ui/src/', 'scripts/'],
  },
  {
    name: 'Core Platform 不得依赖任何插件',
    sourcePrefixes: ['packages/core/src/platform/'],
    forbiddenExternal: (specifier) =>
      specifier.startsWith('@lite-wiki/') &&
      specifier !== '@lite-wiki/core' &&
      specifier !== '@lite-wiki/runtime-bridge',
    forbiddenTargets: ['plugins/'],
  },
  {
    name: 'Workspace UI 插件不得依赖未登记的平台实现',
    sourcePrefixes: ['plugins/workspace-ui/src/'],
    forbiddenTargets: ['packages/core/src/platform/', 'scripts/'],
  },
  {
    name: 'Persistence 不得依赖页面 UI 或宿主启动代码',
    sourcePrefixes: ['packages/core/src/platform/persistence/'],
    forbiddenTargets: ['plugins/workspace-ui/src/', 'scripts/'],
  },
  {
    name: 'Preview 核心不得依赖页面 UI 或构建脚本',
    sourcePrefixes: ['plugins/preview/src/'],
    forbiddenTargets: ['plugins/workspace-ui/src/', 'scripts/'],
  },
]

const sourceFiles = (await Promise.all(sourceRoots.map((sourceRoot) => listSourceFiles(sourceRoot)))).flat()
const sourceFileSet = new Set(sourceFiles)
const violations: BoundaryViolation[] = []

for (const filePath of sourceFiles) {
  const relativeFrom = toRepositoryPath(filePath)
  const source = await readFile(filePath, 'utf8')
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )

  for (const specifier of collectModuleSpecifiers(sourceFile)) {
    const targetPath = resolveSourceTarget(filePath, specifier, sourceFileSet)
    for (const rule of boundaryRules) {
      if (!rule.sourcePrefixes.some((prefix) => relativeFrom.startsWith(prefix))) continue

      if (targetPath) {
        const relativeTo = toRepositoryPath(targetPath)
        const forbidden = rule.forbiddenTargets?.some((prefix) => matchesPathPrefix(relativeTo, prefix)) ?? false
        const kernelImportViolation =
          rule.sourcePrefixes.includes('packages/core/src/kernel/') &&
          !relativeTo.startsWith('packages/core/src/kernel/')

        if (!forbidden && !kernelImportViolation) continue

        violations.push({
          from: relativeFrom,
          message: kernelImportViolation
            ? `${rule.name}：内部模块只能依赖 packages/core/src/kernel/`
            : `${rule.name}：命中了禁止依赖目录`,
          specifier,
          to: relativeTo,
        })
        continue
      }

      if (rule.forbiddenExternal?.(specifier)) {
        violations.push({
          from: relativeFrom,
          message: `${rule.name}：命中了禁止的外部运行时依赖`,
          specifier,
        })
      }
    }
  }
}

assert.deepEqual(violations, [], formatViolations(violations))

console.log(`架构依赖边界测试通过：扫描 ${sourceFiles.length} 个源文件。`)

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
  return files.sort()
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

function resolveSourceTarget(fromPath: string, specifier: string, sourceFileSet: ReadonlySet<string>): string | null {
  let candidate: string
  if (specifier.startsWith('.')) {
    candidate = path.resolve(path.dirname(fromPath), specifier)
  } else if (specifier.startsWith('$:/core/')) {
    candidate = path.join(repositoryRoot, specifier.slice('$:/core/'.length))
  } else {
    return null
  }

  const candidates = [candidate]
  if (!path.extname(candidate)) {
    candidates.push(`${candidate}.ts`, `${candidate}.tsx`)
  }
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
