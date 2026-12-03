import { expect, test, vi } from 'vitest'
import { assertPluginContentModules, definePluginContentModules } from './content-modules.ts'

test('内容模块入口直接定义一个函数，定义时不执行它', () => {
  const invoked = vi.fn()
  const provide = definePluginContentModules((request, snapshot: { source: string }) => {
    invoked()
    return request.kind === 'module'
      ? { id: request.specifier, source: snapshot.source, contentType: 'text/javascript' }
      : null
  })
  expect(Object.isFrozen(provide)).toBe(true)
  expect(invoked).not.toHaveBeenCalled()
  expect(
    provide({ kind: 'module', specifier: '$:/test.js', attributes: {} }, { source: 'export default 1' })
  ).toMatchObject({
    id: '$:/test.js',
    source: 'export default 1'
  })
})

test('非函数默认导出不被接受', () => {
  expect(() => assertPluginContentModules({}, 'wiki')).toThrow(/must default export a function \(wiki\)/)
})
