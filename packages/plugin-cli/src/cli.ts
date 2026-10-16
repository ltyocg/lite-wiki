import { buildPluginPackage } from './plugin-build.ts'
import { createPluginPackage, inspectPluginPackage, resolvePluginDirectory } from './plugin-package.ts'

await main()

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  if (args[0] === '--') args.shift()
  const command = args.shift() ?? 'help'
  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp()
    return
  }

  if (command === 'create') {
    await runCreate(args)
    return
  }
  if (command === 'check') {
    await runCheck(args)
    return
  }
  if (command === 'build') {
    await runBuild(args)
    return
  }

  throw new Error(`未知命令：${command}。运行 pnpm plugin -- help 查看用法。`)
}

async function runCreate(args: string[]): Promise<void> {
  const pluginId = takePositional(args, 'create 需要提供插件 ID，例如 example 或 @acme/example。')
  const directory = takeOption(args, '--directory')
  const shell = takeBooleanOption(args, '--shell')
  assertNoArguments(args)
  const plugin = await createPluginPackage({ directory, pluginId, shell })
  console.log(`插件创建完成：${plugin.directory}`)
  console.log(`插件 ID：${plugin.plugin.id}`)
  console.log('下一步：pnpm plugin -- check ' + plugin.directory)
}

async function runCheck(args: string[]): Promise<void> {
  const directory = takePositional(args, '.')
  assertNoArguments(args)
  const result = await inspectPluginPackage(directory)
  const packageDirectory = resolvePluginDirectory(directory)
  for (const warning of result.warnings) console.warn(`警告：${warning}`)
  if (result.errors.length > 0) {
    console.error(`插件检查失败：${packageDirectory}`)
    for (const error of result.errors) console.error(`- ${error}`)
    process.exitCode = 1
    return
  }
  console.log(`插件检查通过：${result.package?.plugin.id}`)
  console.log(`源码目录：${result.package?.sourceDirectory}`)
}

async function runBuild(args: string[]): Promise<void> {
  const directory = takePositional(args, '.')
  const outputDirectory = takeOption(args, '--output')
  assertNoArguments(args)
  const result = await buildPluginPackage({ packageDirectory: directory, outputDirectory })
  console.log(`插件构建完成：${result.pluginId}`)
  console.log(`输出目录：${result.outputDirectory}`)
  console.log(`构建 Manifest：${result.manifestFile}`)
  console.log(`资源文件数量：${result.fileCount}`)
}

function takePositional(args: string[], message: string): string {
  const index = args.findIndex((argument) => !argument.startsWith('--'))
  if (index < 0) throw new Error(message)
  const [value] = args.splice(index, 1)
  return value
}

function takeOption(args: string[], name: string): string | undefined {
  const index = args.indexOf(name)
  if (index < 0) return undefined
  const value = args[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`${name} 后面必须提供值。`)
  args.splice(index, 2)
  return value
}

function takeBooleanOption(args: string[], name: string): boolean {
  const index = args.indexOf(name)
  if (index < 0) return false
  args.splice(index, 1)
  return true
}

function assertNoArguments(args: readonly string[]): void {
  if (args.length > 0) throw new Error(`未知参数：${args.join(' ')}`)
}

function printHelp(): void {
  console.log(
    `LiteWiki Plugin CLI\n\n命令：\n  create <name|@scope/name> [--directory <path>] [--shell]\n  check [<package-directory>]\n  build [<package-directory>] [--output <directory>]\n\n示例：\n  pnpm plugin -- create reading-mode\n  pnpm plugin -- create @acme/reading-shell --shell\n  pnpm plugin -- check plugins/reading-mode\n  pnpm plugin -- build plugins/reading-mode\n`,
  )
}
