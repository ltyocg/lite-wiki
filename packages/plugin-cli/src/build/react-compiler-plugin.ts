// 插件 CLI 与应用构建共用的 React Compiler 插件。
import { transformSync } from '@babel/core'
import reactCompiler from 'babel-plugin-react-compiler'
import path from 'node:path'
import { type Plugin } from 'rolldown'
import { normalizePath } from './paths.ts'

const supportedExtensions = new Set(['.js', '.jsx', '.ts', '.tsx'])

export function createReactCompilerPlugin(srcDir: string, sourceDirectories: readonly string[]): Plugin {
  return {
    name: 'react-compiler',
    resolveId(source) {
      return source === 'react/compiler-runtime' ? { id: source, external: true } : null
    },
    transform(code, id) {
      if (!shouldCompileWithReactCompiler(id, srcDir, sourceDirectories)) return null
      const result = transformSync(code, {
        ast: false,
        babelrc: false,
        comments: true,
        configFile: false,
        filename: id,
        parserOpts: {
          plugins: ['jsx', 'typescript'],
        },
        plugins: [[reactCompiler, { target: '19' }]],
        sourceMaps: false,
        sourceType: 'module',
      })
      if (!result?.code) return null
      return {
        code: result.code,
        map: null,
      }
    },
  }
}

function shouldCompileWithReactCompiler(id: string, srcDir: string, sourceDirectories: readonly string[]): boolean {
  if (id.startsWith('\0')) return false
  const normalizedId = normalizePath(id)
  const normalizedSrcDir = normalizePath(srcDir)
  const relativeId = normalizedId.startsWith(`${normalizedSrcDir}/`)
    ? normalizedId.slice(normalizedSrcDir.length + 1)
    : null
  return (
    relativeId !== null &&
    sourceDirectories.some((directory) => relativeId.startsWith(`${normalizePath(directory)}/`)) &&
    supportedExtensions.has(path.posix.extname(normalizedId))
  )
}
