import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // 默认不注入 DOM；宿主选择见 docs/testing.md。
    environment: 'node',
    // 测试不导入 CSS（layout.tsx 的 with { type: 'css' } 不在测试路径）。
    css: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['{apps,packages,plugins,tools}/*/src/**/*.test.{ts,tsx}'],
          pool: 'forks',
          fileParallelism: true
        }
      },
      {
        extends: true,
        test: {
          name: 'integration',
          // 跨包集成测试读写 dist/ 真实产物，按串行 fork 进程隔离执行。
          include: ['scripts/*.test.ts'],
          pool: 'forks',
          fileParallelism: false
        }
      }
    ]
  }
})
