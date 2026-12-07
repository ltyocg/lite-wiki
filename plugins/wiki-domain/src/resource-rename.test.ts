import { expect, test } from 'vitest'
import type { LiteWikiDocument, LiteWikiUserComponentEntity } from './local-store.ts'
import { renameComponentResourceReferences } from './resource-rename.ts'

function component(path: string, source: string, previewSource = ''): LiteWikiUserComponentEntity {
  return {
    id: path,
    path,
    title: path,
    kind: 'component',
    contentType: 'text/tsx',
    source,
    previewSource,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
}

function document(source: string): LiteWikiDocument {
  return {
    id: 'document',
    canonicalPath: '首页',
    title: '首页',
    slug: '首页',
    parentId: null,
    kind: 'document',
    contentType: 'text/mdx',
    source,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
}

test('组件重命名只复制引用发生变化的实体，输入对象不被修改', () => {
  const page = document("import Button from 'Button.tsx' with { resolver: 'components' }")
  const untouchedPage = { ...document('# 无引用'), id: 'untouched', canonicalPath: '帮助' }
  const panel = component('Panel.tsx', "import Button from './Button.tsx'", "import Button from './Button.tsx'")
  const untouchedComponent = component('Other.tsx', 'export default function Other() { return null }')
  const plain = { ...document(page.source), id: 'plain', contentType: 'text/plain' as const }
  const documents = [page, untouchedPage, plain]
  const userComponents = [panel, untouchedComponent]
  documents.forEach(Object.freeze)
  userComponents.forEach(Object.freeze)
  Object.freeze(documents)
  Object.freeze(userComponents)
  const result = renameComponentResourceReferences({
    documents,
    userComponents,
    pathChanges: new Map([['Button.tsx', 'Link.tsx']])
  })
  expect(result.documents[0].source).toContain('Link.tsx')
  expect(result.userComponents[0].source).toContain('./Link.tsx')
  expect(result.userComponents[0].previewSource).toContain('./Link.tsx')
  expect(result.documents[1]).toBe(untouchedPage)
  expect(result.documents[2]).toBe(plain)
  expect(result.userComponents[1]).toBe(untouchedComponent)
  expect(page.source).toContain('Button.tsx')
  expect(panel.source).toContain('./Button.tsx')
})

test('重命名没有影响当前引用时，文档与组件集合也保留原引用', () => {
  const documents = [document('# 无引用')]
  const userComponents = [component('Other.tsx', 'export default function Other() { return null }')]
  const result = renameComponentResourceReferences({
    documents,
    userComponents,
    pathChanges: new Map([['Button.tsx', 'Link.tsx']])
  })
  expect(result.documents).toBe(documents)
  expect(result.userComponents).toBe(userComponents)
})

test('移动 CSS Module 时同时改写资源 ID 和组件相对路径', () => {
  const result = renameComponentResourceReferences({
    documents: [document("import style from '$:/components/Panel.module.css'")],
    userComponents: [component('widgets/Card.tsx', "import style from '../Panel.module.css'")],
    pathChanges: new Map([['Panel.module.css', 'widgets/Card.module.css']])
  })
  expect(result.documents[0].source).toBe("import style from '$:/components/widgets/Card.module.css'")
  expect(result.userComponents[0].source).toBe("import style from './Card.module.css'")
})

test('MDX 正文中的英文撇号不会阻断前后的组件导入改写，Markdown 正文不会被 JS 词法器改写', () => {
  const mdx = document(
    ["It's fine here.", '', "import Button from '$:/components/Button.tsx'", '', "Don't break imports."].join('\n')
  )
  const md = { ...mdx, id: 'md', contentType: 'text/markdown' as const }
  const result = renameComponentResourceReferences({
    documents: [mdx, md],
    userComponents: [],
    pathChanges: new Map([['Button.tsx', 'ui/Button.tsx']])
  })
  expect(result.documents[0].source).toContain("import Button from '$:/components/ui/Button.tsx'")
  expect(result.documents[1].source).toBe(md.source)
})
