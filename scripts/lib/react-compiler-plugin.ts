import {transformSync} from '@babel/core'
import reactCompiler from 'babel-plugin-react-compiler'
import path from 'node:path'
import {type Plugin} from 'rolldown'
import {normalizePath} from './paths.ts'

const supportedExtensions = new Set(['.js', '.jsx', '.ts', '.tsx'])

export function createReactCompilerPlugin(srcDir: string): Plugin {
  return {
    name: 'react-compiler',
    resolveId(source) {
      if (source === 'react/compiler-runtime') {
        return {id: source, external: true}
      }

      return null
    },
    transform(code, id) {
      if (!shouldCompileWithReactCompiler(id, srcDir)) {
        return null
      }

      const result = transformSync(code, {
        ast: false,
        babelrc: false,
        comments: true,
        configFile: false,
        filename: id,
        parserOpts: {
          plugins: ['jsx', 'typescript'],
        },
        plugins: [
          [reactCompiler, {target: '19'}],
        ],
        sourceMaps: false,
        sourceType: 'module',
      })

      if (!result?.code) {
        return null
      }

      return {
        code: result.code,
        map: null,
      }
    },
  }
}

function shouldCompileWithReactCompiler(id: string, srcDir: string): boolean {
  if (id.startsWith('\0')) {
    return false
  }

  const normalizedId = normalizePath(id)
  const normalizedSrcDir = normalizePath(srcDir)

  if (!normalizedId.startsWith(`${normalizedSrcDir}/`)) {
    return false
  }

  return supportedExtensions.has(path.posix.extname(normalizedId))
}
