import fs from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
import {build} from 'rolldown'

const require = createRequire(import.meta.url)

export const tailwindAssetsModuleSpecifier = '#lite-wiki/tailwind-assets'
export const tailwindAssetsVirtualId = '\0lite-wiki:tailwind-assets'

const tailwindCssPackageDir = path.dirname(require.resolve('tailwindcss/package.json'))
const tailwindVersion = require('tailwindcss/package.json').version as string
const tailwindRuntimeSourceRelativePath = 'styles/tailwind.css'

const tailwindStylesheetFiles = [
  ['tailwindcss', 'index.css'],
  ['tailwindcss/preflight', 'preflight.css'],
  ['tailwindcss/theme', 'theme.css'],
  ['tailwindcss/utilities', 'utilities.css'],
] as const

export async function buildTailwindAssetsModuleSource(srcDir: string): Promise<{
  code: string
  dependencies: string[]
}> {
  const rootDir = path.dirname(srcDir)
  const tailwindRuntimeCssFile = path.join(srcDir, tailwindRuntimeSourceRelativePath)
  const tailwindRuntimeCss = await fs.readFile(tailwindRuntimeCssFile, 'utf8')
  const stylesheetEntries = await Promise.all(tailwindStylesheetFiles.map(async ([specifier, fileName]) => [
    specifier,
    `/* Synced from tailwindcss ${tailwindVersion} */\n${await fs.readFile(path.join(tailwindCssPackageDir, fileName), 'utf8')}`,
  ] as const))
  const tailwindIframeRuntime = await buildTailwindBrowserRuntimeScript(
    rootDir,
    Object.fromEntries(stylesheetEntries),
  )

  const code = [
    `export const tailwindRuntimeCss = ${JSON.stringify(tailwindRuntimeCss)};`,
    `export const tailwindStylesheets = ${JSON.stringify(Object.fromEntries(stylesheetEntries))};`,
    `export const tailwindIframeRuntime = ${JSON.stringify(tailwindIframeRuntime)};`,
  ].join('\n')

  return {
    code,
    dependencies: [
      path.join(rootDir, 'boot', 'tailwind-browser-runtime.ts'),
      tailwindRuntimeCssFile,
      ...tailwindStylesheetFiles.map(([, fileName]) => path.join(tailwindCssPackageDir, fileName)),
    ],
  }
}

async function buildTailwindBrowserRuntimeScript(
  rootDir: string,
  tailwindStylesheets: Record<string, string>,
): Promise<string> {
  const result = await build({
    input: {
      'tailwind-browser-runtime': path.join(rootDir, 'boot', 'tailwind-browser-runtime.ts'),
    },
    cwd: rootDir,
    external: [],
    write: false,
    platform: 'browser',
    transform: {
      define: {
        'process.env.NODE_ENV': JSON.stringify('production'),
        __LITE_WIKI_TAILWIND_STYLESHEETS__: JSON.stringify(tailwindStylesheets),
      },
    },
    output: {
      format: 'iife',
      name: 'LiteWikiTailwindBrowserRuntime',
      codeSplitting: false,
      entryFileNames: 'tailwind-browser-runtime.js',
      minify: true,
      sourcemap: false,
    },
  })
  const runtimeChunk = result.output?.find((output) => output.type === 'chunk')

  if (!runtimeChunk || runtimeChunk.type !== 'chunk') {
    throw new Error('无法生成 LiteWiki Tailwind 浏览器运行时脚本。')
  }

  return `/* LiteWiki Tailwind browser runtime */\n${runtimeChunk.code}\n`
}
