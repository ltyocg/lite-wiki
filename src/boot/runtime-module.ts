import {createRuntimeApi, type LiteWikiRuntimeState, runtimeStateKeyDescription} from './runtime-common.ts'

export type { LiteWikiComponent, LiteWikiRuntime } from './runtime-common.ts'
export type { LiteWikiFile } from './runtime-common.ts'

const runtimeState = (globalThis as Record<PropertyKey, unknown>)[Symbol.for(runtimeStateKeyDescription)] as
  | LiteWikiRuntimeState
  | undefined
if (!runtimeState) throw new Error('未找到 LiteWiki 运行时状态。')
const LiteWiki = createRuntimeApi(runtimeState)

export default LiteWiki
