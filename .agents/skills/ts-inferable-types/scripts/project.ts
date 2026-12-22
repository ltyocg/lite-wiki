import ts from '@typescript/typescript6'
import fs from 'node:fs'
import path from 'node:path'

const parseConfig = (configPath: string) => {
  const resolved = path.resolve(configPath)
  const configFile = ts.readConfigFile(resolved, ts.sys.readFile)
  if (configFile.error) throw new Error(ts.flattenDiagnosticMessageText(configFile.error.messageText, '\n'))
  return ts.parseJsonConfigFileContent(configFile.config, ts.sys, path.dirname(resolved), undefined, resolved)
}

const collectConfigs = (configPath: string, out: ts.ParsedCommandLine[]) => {
  const resolved = path.resolve(configPath)
  const raw: { references?: ts.ProjectReference[] } = JSON.parse(fs.readFileSync(resolved, 'utf8'))
  const refs = raw.references ?? []
  if (refs.length > 0) {
    for (const ref of refs) {
      const refPath = path.resolve(path.dirname(resolved), ref.path)
      collectConfigs(fs.existsSync(refPath) ? refPath : refPath + '.json', out)
    }
    return
  }
  out.push(parseConfig(resolved))
}

export function loadProject(argv = process.argv) {
  const configArgs = argv
    .filter((a) => a.startsWith('--tsconfig='))
    .flatMap((a) => a.slice('--tsconfig='.length).split(','))
  const parsed: ts.ParsedCommandLine[] = []
  if (configArgs.length > 0) {
    for (const p of configArgs) collectConfigs(p, parsed)
  } else {
    const root = path.resolve('tsconfig.json')
    if (!fs.existsSync(root)) throw new Error('找不到 tsconfig.json；可用 --tsconfig=path 指定配置文件。')
    collectConfigs(root, parsed)
  }
  const [firstConfig] = parsed
  if (!firstConfig) throw new Error('没有解析到任何 tsconfig。')
  const files = [...new Set(parsed.flatMap((p) => p.fileNames).map((f) => path.resolve(f).replace(/\\/g, '/')))].sort()
  const base = parsed.reduce((a, b) => (b.fileNames.length > a.fileNames.length ? b : a), firstConfig)
  const strict = parsed.some((p) => p.options.strict)
  const options = { ...base.options, strict, noEmit: true }
  return { files, options }
}

const norm = (file: string) => path.resolve(file).replace(/\\/g, '/')

export function createProjectService(files: string[], options: ts.CompilerOptions) {
  const texts = new Map<string, string>()
  const versions = new Map<string, number>()
  const originals = new Map<string, string>()
  for (const f of files) {
    const text = ts.sys.readFile(f) ?? ''
    texts.set(norm(f), text)
    originals.set(norm(f), text)
  }
  const host: ts.LanguageServiceHost = {
    getScriptFileNames: () => files,
    getScriptVersion: (f) => String(versions.get(norm(f)) ?? 0),
    getScriptSnapshot: (f) => {
      const t = texts.get(norm(f)) ?? ts.sys.readFile(f)
      return t === undefined ? undefined : ts.ScriptSnapshot.fromString(t)
    },
    getCurrentDirectory: () => process.cwd(),
    getCompilationSettings: () => options,
    getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
    fileExists: (f) => texts.has(norm(f)) || ts.sys.fileExists(f),
    readFile: (f) => texts.get(norm(f)) ?? ts.sys.readFile(f),
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
    useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
    getNewLine: () => '\n',
    realpath: ts.sys.realpath
  }
  const ls = ts.createLanguageService(host)
  const getProgram = () => {
    const program = ls.getProgram()
    if (!program) throw new Error('无法创建 TypeScript Program。')
    return program
  }
  const originalText = (file: string) => {
    const text = originals.get(norm(file))
    if (text === undefined) throw new Error(`找不到源文件快照：${file}`)
    return text
  }
  const update = (file: string, text: string) => {
    const key = norm(file)
    texts.set(key, text)
    versions.set(key, (versions.get(key) ?? 0) + 1)
    return getProgram()
  }
  const restore = (file: string) => update(file, originalText(file))
  return { ls, getProgram, originalText, update, restore }
}
