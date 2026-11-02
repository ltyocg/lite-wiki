import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // 所有测试自备宿主：jsdom 由测试内显式 new JSDOM() 构造并接管 globalThis，
    // 默认 node 环境。未来如需 vitest 托管 DOM，用文件级注释 // @vitest-environment jsdom。
    environment: 'node',
    // 测试位置：scripts/*.test.ts（跨包集成测试）+ 各包 src/ 内与被测源码共置的 *.test.ts。
    include: ['scripts/*.test.ts', 'packages/*/src/**/*.test.{ts,tsx}', 'plugins/*/src/**/*.test.{ts,tsx}'],
    // 等价旧 runner 的逐脚本 spawn：每文件独立 fork 进程 + 全局串行，
    // 保护 globalThis 补丁与 dist/ 真实构建的互斥性。
    pool: 'forks',
    fileParallelism: false,
    // 测试不导入 CSS（layout.tsx 的 with { type: 'css' } 不在测试路径）。
    css: false,
    testTimeout: 30_000,
    hookTimeout: 60_000
  }
})
