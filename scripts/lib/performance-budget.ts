import type { LiteWikiBuildReport } from './build-report.ts'

export type LiteWikiPerformanceBudget = {
  applicationBytes: number
  builtInResourceBytes: number
  contentBundleBytes: number
  contentHandlerBytes: number
  duplicateResourceCount: number
  htmlBytes: number
  largestModuleBytes: number
  previewRuntimeBytes: number
  previewWorkerBytes: number
  vendorBytes: number
}

export type PerformanceBudgetViolation = {
  actual: number
  limit: number
  metric: keyof LiteWikiPerformanceBudget
}

// The limits are intentionally close to the current production artifact while leaving room for normal content growth.
export const defaultPerformanceBudget: LiteWikiPerformanceBudget = {
  applicationBytes: 1_000_000,
  builtInResourceBytes: 128_000,
  contentBundleBytes: 256_000,
  contentHandlerBytes: 600_000,
  duplicateResourceCount: 0,
  htmlBytes: 2_400_000,
  largestModuleBytes: 900_000,
  previewRuntimeBytes: 128_000,
  previewWorkerBytes: 128_000,
  vendorBytes: 1_300_000
}

/** 源码目标保留类型、注释和排版；其余资源预算与生产目标一致。 */
export const sourcePerformanceBudget: LiteWikiPerformanceBudget = {
  ...defaultPerformanceBudget,
  applicationBytes: 1_200_000
}

export function checkPerformanceBudget(
  report: LiteWikiBuildReport,
  budget: LiteWikiPerformanceBudget = defaultPerformanceBudget
): PerformanceBudgetViolation[] {
  const metrics: Record<keyof LiteWikiPerformanceBudget, number> = {
    applicationBytes: report.applicationBytes,
    builtInResourceBytes: report.builtInResourceBytes,
    contentBundleBytes: report.contentBundleBytes,
    contentHandlerBytes: report.contentHandlerBytes,
    duplicateResourceCount: report.duplicateResourceCount,
    htmlBytes: report.htmlBytes,
    largestModuleBytes: report.largestModule.bytes,
    previewRuntimeBytes: report.previewRuntimeBytes,
    previewWorkerBytes: report.previewWorkerBytes,
    vendorBytes: report.vendorBytes
  }

  return (Object.keys(budget) as Array<keyof LiteWikiPerformanceBudget>)
    .filter((metric) => metrics[metric] > budget[metric])
    .map((metric) => ({
      actual: metrics[metric],
      limit: budget[metric],
      metric
    }))
}

export function assertPerformanceBudget(
  report: LiteWikiBuildReport,
  budget: LiteWikiPerformanceBudget = defaultPerformanceBudget
): void {
  const violations = checkPerformanceBudget(report, budget)
  if (violations.length === 0) return

  const message = violations.map(({ actual, limit, metric }) => `${metric}: ${actual} > ${limit}`).join('; ')
  throw new Error(`性能预算超限：${message}`)
}
