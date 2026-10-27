#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const cliFile = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const child = spawn(process.execPath, ['--experimental-strip-types', cliFile, ...process.argv.slice(2)], {
  stdio: 'inherit',
})

child.once('error', (error) => {
  console.error(error)
  process.exitCode = 1
})

child.once('exit', (code, signal) => {
  if (signal) {
    console.error(`lite-wiki-plugin was terminated by signal ${signal}.`)
    process.exitCode = 1
    return
  }
  process.exitCode = code ?? 1
})
