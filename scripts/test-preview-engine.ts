import assert from 'node:assert/strict'
import '../src/plugins/preview/preview-compiler-vendor.ts'
import { compilePreviewRequest, createPreviewCompilerCache } from '../src/plugins/preview/preview-compiler.ts'

const cache = createPreviewCompilerCache()
const request = {
  components: [
    {
      contentType: 'text/tsx' as const,
      id: 'Button.tsx',
      kind: 'component' as const,
      path: 'lw://resource/Button.tsx',
      source:
        "import classes from './Button.module.css'\nexport default function Button() { return <button className={classes.root}>Button</button> }",
      title: 'Button',
    },
  ],
  currentEntity: {
    contentType: 'text/mdx' as const,
    kind: 'document' as const,
    path: 'lw://resource/测试',
    source: "import Button from 'lw://resource/Button.tsx'\n\n# 测试\n\n<Button />",
    title: '测试',
  },
  styles: [
    {
      path: 'lw://resource/Button.module.css',
      text: '.root { color: red; }',
      type: 'text/css',
    },
  ],
  variables: [],
}

const firstResult = await compilePreviewRequest(request, { cache })
assert.match(firstResult.current.source, /react\/jsx-runtime/)
assert.equal(firstResult.components['lw://resource/Button.tsx']?.dependencies[0], undefined)
assert.ok(firstResult.styles['lw://resource/Button.module.css'])
assert.ok(firstResult.cache.misses >= 3)

const secondResult = await compilePreviewRequest(request, { cache })
assert.ok(secondResult.cache.hits >= 3)
assert.equal(secondResult.current.cacheKey, firstResult.current.cacheKey)

await assert.rejects(
  () =>
    compilePreviewRequest({
      ...request,
      currentEntity: {
        contentType: 'text/tsx',
        id: 'Broken.tsx',
        kind: 'component',
        path: 'lw://resource/Broken.tsx',
        source: '<div />',
        title: 'Broken',
      },
    }),
  (error: unknown) => {
    assert.equal((error as { code?: string }).code, 'jsx-default-export-required')
    return true
  },
)

console.log('预览 Worker 编译、缓存和诊断测试通过。')
