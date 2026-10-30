import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptsDirectory = path.dirname(fileURLToPath(import.meta.url))
const testScripts = [
  'test-document-model.ts',
  'test-preview-engine.ts',
  'test-css-modules-plugin.ts',
  'test-css-module-hot-update.ts',
  'test-shared-objects.ts',
  'test-plugin-system.ts',
  'test-html-output.ts',
  'test-plugin-addresses.ts',
  'test-plugin-cli.ts',
  'test-resource-store-contract.ts',
  'test-boot-resources.ts',
  'test-runtime-loader.ts',
  'test-runtime-hot-update.ts',
  'test-application-hot-update.ts',
  'test-react-hot-update.ts',
  'test-built-runtime.ts',
  'test-runtime-worker.ts',
  'test-wiki-domain-plugin.ts',
  'test-workspace-ui-plugin.ts',
  'test-locale-registry.ts',
  'test-architecture-boundaries.ts',
  'test-quality-matrix.ts'
]

for (const testScript of testScripts) {
  const exitCode = await runTestScript(testScript)

  if (exitCode !== 0) {
    process.exitCode = exitCode
    break
  }
}

function runTestScript(testScript: string): Promise<number> {
  const scriptPath = path.join(scriptsDirectory, testScript)

  console.log(`\n运行测试: ${testScript}`)

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--experimental-strip-types', scriptPath], {
      stdio: 'inherit'
    })

    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (signal) {
        console.error(`测试进程被信号 ${signal} 终止。`)
        resolve(1)
        return
      }

      resolve(code ?? 1)
    })
  })
}
