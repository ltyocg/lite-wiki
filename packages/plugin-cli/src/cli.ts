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

  throw new Error(`Unknown command: ${command}. Run pnpm plugin -- help for usage.`)
}

async function runCreate(args: string[]): Promise<void> {
  const pluginId = takePositional(args, 'create requires a plugin ID, for example example or @acme/example.')
  const directory = takeOption(args, '--directory')
  const shell = takeBooleanOption(args, '--shell')
  assertNoArguments(args)
  const plugin = await createPluginPackage({ directory, pluginId, shell })
  console.log(`Plugin created: ${plugin.directory}`)
  console.log(`Plugin ID: ${plugin.manifest.id}`)
  console.log('Next step: pnpm plugin -- check ' + plugin.directory)
}

async function runCheck(args: string[]): Promise<void> {
  const directory = takePositional(args, '.')
  assertNoArguments(args)
  const result = await inspectPluginPackage(directory)
  const packageDirectory = resolvePluginDirectory(directory)
  for (const warning of result.warnings) console.warn(`Warning: ${warning}`)
  if (result.errors.length > 0) {
    console.error(`Plugin check failed: ${packageDirectory}`)
    for (const error of result.errors) console.error(`- ${error}`)
    process.exitCode = 1
    return
  }
  console.log(`Plugin check passed: ${result.package?.manifest.id}`)
  console.log(`Source directory: ${result.package?.sourceDirectory}`)
}

async function runBuild(args: string[]): Promise<void> {
  const directory = takePositional(args, '.')
  const outputDirectory = takeOption(args, '--output')
  const source = takeBooleanOption(args, '--source')
  assertNoArguments(args)
  const result = await buildPluginPackage({ packageDirectory: directory, outputDirectory, source })
  console.log(`Plugin build completed: ${result.pluginId}`)
  console.log(`Output directory: ${result.outputDirectory}`)
  console.log(`Build manifest: ${result.manifestFile}`)
  console.log(`Resource bundles: ${result.resourceBundleFile}`)
  console.log(`Resource file count: ${result.fileCount}`)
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
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value.`)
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
  if (args.length > 0) throw new Error(`Unknown arguments: ${args.join(' ')}`)
}

function printHelp(): void {
  console.log(
    `LiteWiki Plugin CLI\n\nCommands:\n  create <name|@scope/name> [--directory <path>] [--shell]\n  check [<package-directory>]\n  build [<package-directory>] [--output <directory>] [--source]\n\nExamples:\n  pnpm plugin -- create reading-mode\n  pnpm plugin -- create @acme/reading-shell --shell\n  pnpm plugin -- check plugins/reading-mode\n  pnpm plugin -- build plugins/reading-mode\n  pnpm plugin -- build plugins/reading-mode --source\n`
  )
}
