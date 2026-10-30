// 插件 CLI 与应用构建共用的 React Compiler 插件。
import { transformSync } from '@babel/core'
import type { RuntimeParsedSource } from '@lite-wiki/runtime'
import reactCompiler from 'babel-plugin-react-compiler'
import path from 'node:path'
import { type Plugin } from 'rolldown'
import { parse } from 'sucrase/dist/parser/index.js'
import { normalizePath } from './paths.ts'

const supportedExtensions = new Set(['.js', '.jsx', '.ts', '.tsx'])

export type ReactCompilerInstrumentation = (source: string, parsed: RuntimeParsedSource) => string

export function createReactCompilerPlugin(
  srcDir: string,
  sourceDirectories: readonly string[],
  instrument?: ReactCompilerInstrumentation,
): Plugin {
  return {
    name: 'react-compiler',
    resolveId(source) {
      // 保持外部引用，让依赖收集把 compiler-runtime 纳入 vendor 构建计划。
      return source === 'react/compiler-runtime' ? { id: source, external: true } : null
    },
    transform(code, id) {
      if (!shouldCompileWithReactCompiler(id, srcDir, sourceDirectories)) return null
      const result = transformSync(code, {
        ast: false,
        babelrc: false,
        // 保留注释：React Compiler 依赖 "use no memo" 等指令注释决定跳过范围。
        comments: true,
        configFile: false,
        filename: id,
        parserOpts: {
          plugins: ['jsx', 'typescript']
        },
        plugins: [[reactCompiler, { target: '19' }]],
        sourceMaps: false,
        sourceType: 'module'
      })
      if (!result?.code) return null
      return {
        code: instrument ? instrument(result.code, parse(result.code, true, true, false)) : result.code,
        map: null
      }
    }
  }
}

function shouldCompileWithReactCompiler(id: string, srcDir: string, sourceDirectories: readonly string[]): boolean {
  // 虚拟模块没有对应源文件，不能进 Babel。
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
