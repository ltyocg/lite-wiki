import { describe, expect, test } from 'vitest'
import { parseBuildOptions } from './lib/build-options.ts'

describe('parseBuildOptions', () => {
  test('无参数时返回空选项', () => {
    expect(parseBuildOptions([])).toStrictEqual({})
    expect(parseBuildOptions(['--'])).toStrictEqual({})
  })

  test('空格与等号两种形式解析插件列表并过滤空白项', () => {
    expect(parseBuildOptions(['--plugins', 'wiki-ui, mdx'])).toStrictEqual({ pluginNames: ['wiki-ui', 'mdx'] })
    expect(parseBuildOptions(['--plugins=wiki-ui,mdx'])).toStrictEqual({ pluginNames: ['wiki-ui', 'mdx'] })
    expect(parseBuildOptions(['--source-plugins', 'mdx'])).toStrictEqual({ sourcePluginNames: ['mdx'] })
    expect(parseBuildOptions(['--source-plugins=mdx'])).toStrictEqual({ sourcePluginNames: ['mdx'] })
  })

  test('多个 --plugins 参数合并', () => {
    expect(parseBuildOptions(['--plugins=a', '--plugins', 'b'])).toStrictEqual({ pluginNames: ['a', 'b'] })
  })

  test('--output 支持空格与等号形式且只允许出现一次', () => {
    expect(parseBuildOptions(['--output', 'wiki.html'])).toStrictEqual({ outputFileName: 'wiki.html' })
    expect(parseBuildOptions(['--output=wiki.html'])).toStrictEqual({ outputFileName: 'wiki.html' })
    expect(() => parseBuildOptions(['--output=a.html', '--output=b.html'])).toThrow(/只能指定一次/)
    expect(() => parseBuildOptions(['--output=a.html', '--output', 'b.html'])).toThrow(/只能指定一次/)
  })

  test('--source 全选源码模式且与 --source-plugins 互斥', () => {
    expect(parseBuildOptions(['--source'])).toStrictEqual({ source: true })
    expect(() => parseBuildOptions(['--source', '--source-plugins=mdx'])).toThrow(/不能同时使用/)
  })

  test('选项值为空或缺失时报错', () => {
    expect(() => parseBuildOptions(['--plugins'])).toThrow(/必须提供插件名称/)
    expect(() => parseBuildOptions(['--plugins'])).toThrow(/必须提供插件名称/)
    expect(() => parseBuildOptions(['--plugins', '--source'])).toThrow(/必须提供插件名称/)
    expect(() => parseBuildOptions(['--plugins=,'])).toThrow(/至少提供一个/)
    expect(() => parseBuildOptions(['--source-plugins=,'])).toThrow(/至少提供一个/)
    expect(() => parseBuildOptions(['--output'])).toThrow(/必须提供/)
    expect(() => parseBuildOptions(['--output='])).toThrow(/必须提供/)
  })

  test('未知选项报错并列出支持的选项', () => {
    expect(() => parseBuildOptions(['--minify'])).toThrow(/未知构建选项/)
  })
})
