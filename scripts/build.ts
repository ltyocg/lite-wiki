import {buildLiteWiki} from './lib/build-lite-wiki.ts'

const result = await buildLiteWiki({ mode: 'production' })

console.log(`生成完成: ${result.outputFile}`)
console.log(`组件数量: ${result.componentCount}`)
