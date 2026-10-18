import { createApplicationRuntimeLoader } from './platform/browser/application-runtime-loader.ts'

const runtimeModuleLoader = createApplicationRuntimeLoader()
const applicationHost = await runtimeModuleLoader.import('$:/core/platform/browser/application-host.js')
const startApplication = applicationHost.startApplication
if (typeof startApplication !== 'function') {
  throw new Error('应用入口没有导出 startApplication。')
}
await startApplication(document.body)
