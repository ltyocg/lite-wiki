import { bootstrap } from './bootstrap.ts'
import { selectSnapshotSource } from './snapshot-source.ts'

try {
  await bootstrap(document, selectSnapshotSource(document))
} catch (error) {
  console.error(error)
  const pre = document.createElement('pre')
  pre.setAttribute('data-lite-wiki-bootstrap-error', '')
  pre.attributeStyleMap.set('white-space', 'pre-wrap')
  pre.attributeStyleMap.set('font-family', 'ui-monospace, SFMono-Regular, Consolas, monospace')
  pre.textContent = error instanceof Error ? (error.stack ?? error.message) : String(error)
  document.body.appendChild(pre)
}
