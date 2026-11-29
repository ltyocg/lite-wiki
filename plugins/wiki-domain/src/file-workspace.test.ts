import { ResourceStore } from '@lite-wiki/core'
import { expect, test } from 'vitest'
import { buildFileTree, createFileTreeDirectory, moveFileInWorkspace } from './file-workspace.ts'
import { type LiteWikiDirectory, type LiteWikiFile, syncWorkspaceResources } from './local-store.ts'
import { createComponentResourceId } from './wiki-paths.ts'
import { readWikiContent, type WikiContent } from './wiki-storage.ts'

const now = '2026-01-01T00:00:00.000Z'
const emptyWiki: WikiContent = { documents: [], userComponents: [], userStyles: [], userDirectories: [] }

function file(path: string, source = ''): LiteWikiFile {
  const fields = { id: createComponentResourceId(path), path, title: path, source, createdAt: now, updatedAt: now }
  return path.endsWith('.css')
    ? { ...fields, contentType: 'text/css', kind: 'style' }
    : { ...fields, contentType: 'text/tsx', kind: 'component', previewSource: '' }
}

function directory(path: string): LiteWikiDirectory {
  return { id: createComponentResourceId(path), kind: 'directory', path, createdAt: now, updatedAt: now }
}

function entries(wiki: WikiContent) {
  return [...wiki.userComponents, ...wiki.userStyles, ...wiki.userDirectories]
}

test('空目录可创建，可排序，且在保存与重新载入后保留', () => {
  const store = new ResourceStore([])
  const first = file('a.tsx')
  const second = file('sub/b.module.css')
  if (first.kind !== 'component' || second.kind !== 'style') throw new Error('Invalid fixtures')
  syncWorkspaceResources(store, { ...emptyWiki, userComponents: [first], userStyles: [second] })
  expect(createFileTreeDirectory(store, '', 'empty')).toBe('empty')
  expect(() => createFileTreeDirectory(store, 'a.tsx', 'nested')).toThrow(/cannot be files|Invalid component directory/)
  expect(() => createFileTreeDirectory(store, '', 'sub')).toThrow(/already contains/)
  const wiki = readWikiContent(store.listResources())
  expect(buildFileTree(entries(wiki)).get('empty')).toStrictEqual([])

  const result = moveFileInWorkspace({
    wiki,
    sourcePath: 'empty',
    drop: { targetPath: 'a.tsx', position: 'before' },
    updatedAt: now
  })!
  expect(result.pathChanges.size).toBe(0)
  syncWorkspaceResources(store, result.wiki)
  const restored = ResourceStore.fromSnapshot(store.exportItems())
  const root = buildFileTree(entries(readWikiContent(restored.listResources()))).get('')
  expect(root?.map(({ path, kind }) => [path, kind])).toStrictEqual([
    ['empty', 'directory'],
    ['a.tsx', 'file'],
    ['sub', 'directory']
  ])
})

test('移动整个目录时改写内部与外部的组件和 CSS Module 引用', () => {
  const panel = file('ui/Panel.tsx', "import styles from './Panel.module.css'\nimport Helper from '../Helper.tsx'")
  const helper = file('Helper.tsx', "export { default } from './ui/Panel.tsx'")
  const style = file('ui/Panel.module.css', '.root {}')
  if (panel.kind !== 'component' || style.kind !== 'style' || helper.kind !== 'component')
    throw new Error('Invalid fixtures')
  panel.previewSource = "import('$:/components/ui/Panel.module.css')"
  const wiki: WikiContent = {
    ...emptyWiki,
    userComponents: [panel, helper],
    userStyles: [style],
    userDirectories: [directory('ui'), directory('target'), directory('ui/empty')]
  }
  const result = moveFileInWorkspace({
    wiki,
    sourcePath: 'ui',
    drop: { targetPath: 'target', position: 'inside' },
    updatedAt: now
  })!

  expect(result.movedPath).toBe('target/ui')
  expect(result.wiki.userDirectories.map(({ path }) => path)).toStrictEqual(['target/ui', 'target', 'target/ui/empty'])
  expect(result.wiki.userComponents[0]).toMatchObject({
    id: '$:/components/target/ui/Panel.tsx',
    source: "import styles from './Panel.module.css'\nimport Helper from '../../Helper.tsx'",
    previewSource: "import('$:/components/target/ui/Panel.module.css')"
  })
  expect(result.wiki.userComponents[1].source).toBe("export { default } from './target/ui/Panel.tsx'")
  expect(result.wiki.userStyles[0].path).toBe('target/ui/Panel.module.css')
})

test('文件不能作为父节点，目录不能移动到子树内，也不会合并同名目录', () => {
  const leaf = file('a.tsx')
  if (leaf.kind !== 'component') throw new Error('Invalid fixtures')
  const wiki: WikiContent = {
    ...emptyWiki,
    userComponents: [leaf],
    userDirectories: ['ui', 'ui/sub', 'target', 'target/ui'].map(directory)
  }
  const moveInto = (targetPath: string) =>
    moveFileInWorkspace({
      wiki,
      sourcePath: 'ui',
      drop: { targetPath, position: 'inside' },
      updatedAt: now
    })
  expect(moveInto('a.tsx')).toBeNull()
  expect(moveInto('ui/sub')).toBeNull()
  expect(() => moveInto('target')).toThrow(/already contains/)
})
