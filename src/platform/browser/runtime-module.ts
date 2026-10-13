import {getRuntimeApi} from './runtime-plugin.ts'

export type { LiteWikiComponent, LiteWikiRuntime } from './runtime-common.ts'
export type { LiteWikiFile } from './runtime-common.ts'

const LiteWiki = getRuntimeApi()

export default LiteWiki
