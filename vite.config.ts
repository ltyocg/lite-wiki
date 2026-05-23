import babel from '@rolldown/plugin-babel'
import react, {reactCompilerPreset} from '@vitejs/plugin-react'
import path from 'node:path'
import {defineConfig} from 'vite'
import {liteWikiDevCompatPlugin} from './scripts/lib/vite-dev-plugin.ts'

// https://vite.dev/config/
export default defineConfig(({command}) => ({
  resolve: {
    alias: [
      {
        find: '#lite-wiki/runtime',
        replacement: path.resolve(__dirname, 'src/dev-runtime.ts'),
      },
      {
        find: /^\$:\//,
        replacement: `${path.resolve(__dirname, 'src').replace(/\\/g, '/')}/`,
      },
    ],
  },
  plugins: [
    liteWikiDevCompatPlugin(path.resolve(__dirname, 'src')),
    react(),
    ...(command === 'serve'
      ? []
      : [babel({presets: [reactCompilerPreset()]})]),
  ],
}))
