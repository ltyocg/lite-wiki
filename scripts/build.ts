import {buildLiteWiki} from './lib/build-lite-wiki.ts'

const result = await buildLiteWiki({ mode: 'production' })

console.log(`生成完成: ${result.outputFile}`)
console.log(`构建报告: ${result.reportFile}`)
console.log(`组件数量: ${result.componentCount}`)
console.log(`HTML 大小: ${result.report.htmlBytes} bytes`)
console.log(`最大模块: ${result.report.largestModule.path} (${result.report.largestModule.bytes} bytes)`)
console.log(`Preview Worker: ${result.report.previewWorkerBytes} bytes`)
console.log(`预览运行时总和: ${result.report.previewRuntimeBytes} bytes`)
