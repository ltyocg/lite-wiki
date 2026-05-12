import fs from 'node:fs/promises'
import path from 'node:path'
import ts from 'typescript'

const rootDir = process.cwd()
const srcDir = path.join(rootDir, 'src')
const bootFile = path.join(rootDir, 'boot', 'boot.ts')
const distDir = path.join(rootDir, 'dist')
const outputFile = path.join(distDir, 'lite-wiki.html')

const moduleExtensions = new Set(['.ts'])
const resourceTypes = new Map([
  ['.json', 'application/json'],
  ['.txt', 'text/plain; charset=utf-8'],
])

const sourceFiles = await collectSourceFiles(srcDir)
const entries = sourceFiles.map(createSourceEntry).sort((a, b) => a.virtualPath.localeCompare(b.virtualPath))
assertNoDuplicateVirtualPaths(entries)
const entryByAbsolutePath = new Map(entries.map((entry) => [entry.absolutePath, entry]))
const entryByVirtualPath = new Map(entries.map((entry) => [entry.virtualPath, entry]))
const bootScript = await buildBootScript()

const components = []
for (const entry of entries) {
  if (entry.kind === 'module') {
    components.push(await buildModuleComponent(entry))
    continue
  }

  components.push(await buildResourceComponent(entry))
}

await fs.mkdir(distDir, { recursive: true })
await fs.writeFile(outputFile, buildHtml(components, bootScript), 'utf8')

console.log(`生成完成: ${outputFile}`)
console.log(`组件数量: ${components.length}`)

function createSourceEntry(absolutePath) {
  const relativePath = normalizePath(path.relative(srcDir, absolutePath))
  const extension = path.extname(relativePath)

  if (moduleExtensions.has(extension)) {
    return {
      absolutePath,
      relativePath,
      extension,
      kind: 'module',
      type: 'application/javascript',
      virtualPath: toVirtualPath(relativePath),
    }
  }

  const resourceType = resourceTypes.get(extension)
  if (resourceType) {
    return {
      absolutePath,
      relativePath,
      extension,
      kind: 'resource',
      type: resourceType,
      virtualPath: toVirtualPath(relativePath),
    }
  }

  throw new Error(`不支持的源文件类型: ${relativePath}`)
}

async function buildModuleComponent(entry) {
  const sourceText = await fs.readFile(entry.absolutePath, 'utf8')
  const compiledText = entry.extension === '.ts'
    ? compileTypeScript(entry.relativePath, sourceText)
    : sourceText

  const rewrittenText = rewriteModuleSpecifiers(compiledText, entry)

  return {
    path: entry.virtualPath,
    type: entry.type,
    text: appendSourceUrl(rewrittenText, entry.virtualPath),
  }
}

async function buildResourceComponent(entry) {
  return {
    path: entry.virtualPath,
    type: entry.type,
    text: await fs.readFile(entry.absolutePath, 'utf8'),
  }
}

function compileTypeScript(relativePath, sourceText) {
  const result = ts.transpileModule(sourceText, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true,
      sourceMap: false,
      removeComments: false,
      newLine: ts.NewLineKind.LineFeed,
    },
    fileName: relativePath,
    reportDiagnostics: true,
  })

  const diagnostics = result.diagnostics ?? []
  if (diagnostics.length > 0) {
    const message = ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCanonicalFileName: (fileName) => fileName,
      getCurrentDirectory: () => rootDir,
      getNewLine: () => '\n',
    })
    throw new Error(`TypeScript 编译失败:\n${message}`)
  }

  return result.outputText
}

function rewriteModuleSpecifiers(sourceText, importerEntry) {
  const sourceFile = ts.createSourceFile(
    importerEntry.relativePath.replace(/\.ts$/, '.js'),
    sourceText,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.JS,
  )

  const transformer = (context) => {
    const { factory } = context

    const visit = (node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        return factory.updateImportDeclaration(
          node,
          node.modifiers,
          node.importClause,
          factory.createStringLiteral(resolveModuleSpecifier(node.moduleSpecifier.text, importerEntry)),
          node.attributes,
        )
      }

      if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        return factory.updateExportDeclaration(
          node,
          node.modifiers,
          node.isTypeOnly,
          node.exportClause,
          factory.createStringLiteral(resolveModuleSpecifier(node.moduleSpecifier.text, importerEntry)),
          node.attributes,
        )
      }

      if (
        ts.isCallExpression(node)
        && node.expression.kind === ts.SyntaxKind.ImportKeyword
        && node.arguments.length === 1
        && ts.isStringLiteral(node.arguments[0])
      ) {
        return factory.updateCallExpression(
          node,
          node.expression,
          node.typeArguments,
          [factory.createStringLiteral(resolveModuleSpecifier(node.arguments[0].text, importerEntry))],
        )
      }

      return ts.visitEachChild(node, visit, context)
    }

    return (node) => ts.visitNode(node, visit)
  }

  const result = ts.transform(sourceFile, [transformer])
  const transformedSourceFile = result.transformed[0]
  const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed })
  const output = printer.printFile(transformedSourceFile)
  result.dispose()
  return output
}

function resolveModuleSpecifier(specifier, importerEntry) {
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    const targetEntry = resolveRelativeModuleSpecifier(specifier, importerEntry)
    return targetEntry.virtualPath
  }

  if (specifier.startsWith('$:/')) {
    const targetEntry = resolveVirtualModuleSpecifier(specifier)
    return targetEntry.virtualPath
  }

  throw new Error(
    `不支持裸模块导入: "${specifier}" (来源: ${importerEntry.relativePath})。MVP 原型只支持相对路径或 "$:/" 虚拟路径导入。`,
  )
}

function resolveRelativeModuleSpecifier(specifier, importerEntry) {
  const importerDirectory = path.dirname(importerEntry.absolutePath)
  const basePath = path.resolve(importerDirectory, specifier)

  for (const candidate of expandModuleCandidates(basePath)) {
    const entry = entryByAbsolutePath.get(candidate)
    if (!entry) {
      continue
    }

    if (entry.kind !== 'module') {
      throw new Error(`模块导入不能指向非 JS 模块资源: "${specifier}" (来源: ${importerEntry.relativePath})`)
    }

    return entry
  }

  throw new Error(`无法解析模块导入: "${specifier}" (来源: ${importerEntry.relativePath})`)
}

function resolveVirtualModuleSpecifier(specifier) {
  const directMatch = entryByVirtualPath.get(normalizeVirtualSpecifier(specifier))
  if (directMatch) {
    if (directMatch.kind !== 'module') {
      throw new Error(`模块导入不能指向非 JS 模块资源: "${specifier}"`)
    }
    return directMatch
  }

  for (const candidate of expandVirtualModuleCandidates(specifier)) {
    const entry = entryByVirtualPath.get(candidate)
    if (!entry) {
      continue
    }

    if (entry.kind !== 'module') {
      throw new Error(`模块导入不能指向非 JS 模块资源: "${specifier}"`)
    }

    return entry
  }

  throw new Error(`无法解析虚拟模块导入: "${specifier}"`)
}

function expandModuleCandidates(basePath) {
  const extension = path.extname(basePath)
  const normalizedBasePath = path.normalize(basePath)

  if (extension) {
    return [path.normalize(normalizedBasePath)]
  }

  return [
    path.normalize(`${normalizedBasePath}.ts`),
    path.normalize(path.join(normalizedBasePath, 'index.ts')),
  ]
}

function expandVirtualModuleCandidates(specifier) {
  const normalizedSpecifier = normalizeVirtualSpecifier(specifier)
  const extension = path.posix.extname(normalizedSpecifier)

  if (extension) {
    return [rewriteVirtualExtension(normalizedSpecifier)]
  }

  return [
    `${normalizedSpecifier}.js`,
    `${normalizedSpecifier}/index.js`,
  ]
}

function normalizeVirtualSpecifier(specifier) {
  const normalizedSpecifier = specifier.replace(/\\/g, '/')
  return rewriteVirtualExtension(normalizedSpecifier)
}

function rewriteVirtualExtension(specifier) {
  if (specifier.endsWith('.ts')) {
    return `${specifier.slice(0, -3)}.js`
  }

  return specifier
}

function toVirtualPath(relativePath) {
  const normalizedRelativePath = normalizePath(relativePath)
  if (normalizedRelativePath.endsWith('.ts')) {
    return `$:/${normalizedRelativePath.slice(0, -3)}.js`
  }

  return `$:/${normalizedRelativePath}`
}

function normalizePath(filePath) {
  return filePath.split(path.sep).join('/')
}

async function collectSourceFiles(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true })
  const collected = []

  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name)

    if (entry.isDirectory()) {
      collected.push(...await collectSourceFiles(absolutePath))
      continue
    }

    if (!entry.isFile()) {
      continue
    }

    if (entry.name.endsWith('.d.ts')) {
      continue
    }

    const extension = path.extname(entry.name)
    if (moduleExtensions.has(extension) || resourceTypes.has(extension)) {
      collected.push(path.normalize(absolutePath))
    }
  }

  return collected
}

function assertNoDuplicateVirtualPaths(entries) {
  const seen = new Set()

  for (const entry of entries) {
    if (seen.has(entry.virtualPath)) {
      throw new Error(`发现重复的虚拟路径: ${entry.virtualPath}`)
    }

    seen.add(entry.virtualPath)
  }
}

function buildHtml(components, bootScript) {
  const serializedComponents = JSON.stringify(components).replace(/</g, '\\u003C')
  const inlinedBootScript = bootScript.trim()

  return `<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>LiteWiki MVP</title>
</head>
<body>
  <script class="lite-wiki-components-store" type="application/json">${serializedComponents}</script>
  <script type="module">${inlinedBootScript}</script>
</body>
</html>
`
}

async function buildBootScript() {
  const sourceText = await fs.readFile(bootFile, 'utf8')
  const relativeBootPath = normalizePath(path.relative(rootDir, bootFile))
  const compiledText = compileTypeScript(relativeBootPath, sourceText).trim()
  return appendSourceUrl(compiledText, relativeBootPath.replace(/\.ts$/, '.js'))
}

function appendSourceUrl(sourceText, sourceUrl) {
  return `${sourceText.trimEnd()}\n//# sourceURL=${sourceUrl}\n`
}
