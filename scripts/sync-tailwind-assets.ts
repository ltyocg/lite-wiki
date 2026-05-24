import fs from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const require = createRequire(import.meta.url)
const tailwindCssDir = path.dirname(require.resolve('tailwindcss/package.json'))
const browserBundleFile = path.join(path.dirname(require.resolve('@tailwindcss/browser/package.json')), 'dist', 'index.global.js')
const scriptsDir = path.dirname(fileURLToPath(import.meta.url))
const outputDir = path.resolve(scriptsDir, '../src/vendor/tailwindcss')
const iframeRuntimeFile = path.resolve(scriptsDir, '../src/vendor/tailwind-iframe-runtime.js.txt')

const cssAssets = [
  'index.css',
  'preflight.css',
  'theme.css',
  'utilities.css',
]

await fs.mkdir(outputDir, {recursive: true})

for (const asset of cssAssets) {
  const source = path.join(tailwindCssDir, asset)
  const dest = path.join(outputDir, asset)
  const sourceContents = await fs.readFile(source, 'utf8')
  let destContents: string | null = null

  try {
    destContents = await fs.readFile(dest, 'utf8')
  } catch (error: unknown) {
    if (!(error && typeof error === 'object' && 'code' in error && (error as {code: string}).code === 'ENOENT')) {
      throw error
    }
  }

  const header = `/* Synced from tailwindcss ${require('tailwindcss/package.json')['version']} */\n`
  const nextContents = header + sourceContents

  if (destContents !== nextContents) {
    await fs.writeFile(dest, nextContents, 'utf8')
    console.info(`Synced tailwindcss/${asset}`)
  }
}

const iframeRuntime = await fs.readFile(browserBundleFile, 'utf8')
const iframeRuntimeNext = `/* @tailwindcss/browser runtime for iframe previews */\n${iframeRuntime}\n`
let iframeRuntimeCurrent: string | null = null
try {
  iframeRuntimeCurrent = await fs.readFile(iframeRuntimeFile, 'utf8')
} catch (error: unknown) {
  if (!(error && typeof error === 'object' && 'code' in error && (error as {code: string}).code === 'ENOENT')) {
    throw error
  }
}

if (iframeRuntimeCurrent !== iframeRuntimeNext) {
  await fs.writeFile(iframeRuntimeFile, iframeRuntimeNext, 'utf8')
  console.info(`Synced tailwind iframe runtime`)
}
