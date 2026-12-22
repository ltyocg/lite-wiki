import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

function fixture(t: TestContext, original: string) {
  const directory = mkdtempSync(join(tmpdir(), 'lite-wiki-inferable-types-'))
  const file = join(directory, 'fixture.ts')
  const config = join(directory, 'tsconfig.json')
  t.after(() => {
    rmSync(config, { force: true })
    rmSync(file, { force: true })
    rmdirSync(directory)
  })
  writeFileSync(file, original)
  writeFileSync(
    config,
    JSON.stringify({
      compilerOptions: { strict: true, target: 'esnext', module: 'esnext', types: [], noEmit: true },
      files: ['fixture.ts']
    })
  )
  return {
    contents: () => readFileSync(file, 'utf8'),
    run: (...args: string[]) =>
      execFileSync(
        process.execPath,
        [fileURLToPath(new URL('./trim-types.ts', import.meta.url)), `--tsconfig=${config}`, ...args],
        { cwd: fileURLToPath(new URL('../../../../', import.meta.url)), encoding: 'utf8' }
      )
  }
}

test('精简返回类型，但保留导出签名中的只读和可选属性', (t) => {
  const original = `export class Lifecycle {
  listStates(): readonly string[] { return ['active'] }
}
export function state<T>(id: T): { readonly id: T } { return { id } }
export function metadata(): { title?: string } { return { title: String(1) } }
export function count(): number { return Number('1') }
export const queue: string[] = []
export const render: (n: number) => string = n => String(n)
export function isString(value: unknown): value is string { return typeof value === 'string' }
function identity<T>(value: T): T { return value }
export const label = identity(String(1))
`
  const source = fixture(t, original)
  const preview = source.run('--verbose')
  assert.match(preview, /public-declaration-changed/)
  assert.equal(source.contents(), original)

  source.run('--apply')
  assert.equal(
    source.contents(),
    original.replace('count(): number', 'count()').replace('identity<T>(value: T): T', 'identity<T>(value: T)')
  )
})

test('参数轮删除可推断的参数，同时保留独立参数和返回类型', (t) => {
  const original = `export function format(value: number = 0): string { return String(value) }
export const labels = [1, 2].map((n: number): string => String(n))
export function isString(value: unknown): value is string { return typeof value === 'string' }
`
  const source = fixture(t, original)
  source.run('--params-only', '--apply')
  assert.equal(
    source.contents(),
    original.replace('value: number =', 'value =').replace('(n: number): string', '(n): string')
  )
})
