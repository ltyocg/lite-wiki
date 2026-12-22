import type { LanguageService, Type, TypeChecker } from '@typescript/typescript6'

export const UNUSED_CODES = new Set([6133, 6192, 6196])

export function typeChangeReason(checker: TypeChecker, original: Type, inferred: Type, before: string, after: string) {
  const detail = `${before} => ${after}`
  for (const [pattern, label] of [
    [/\bany\b/, 'any'],
    [/\bnever\b/, 'never'],
    [/\{\}/, 'empty object']
  ] as const) {
    if (pattern.test(after) && !pattern.test(before)) return `degraded(adds ${label}): ${detail}`
  }
  const originalToInferred = checker.isTypeAssignableTo(original, inferred)
  if (!checker.isTypeAssignableTo(inferred, original)) {
    return `not-subtype(${originalToInferred ? 'wider' : 'different'}): ${detail}`
  }
  if (!originalToInferred) return `narrowed-type: ${detail}`
}

interface Removal {
  removeStart: number
  removeEnd: number
}

export function removeAnnotations(text: string, removals: readonly Removal[]) {
  for (const { removeStart, removeEnd } of removals.toSorted((a, b) => b.removeStart - a.removeStart)) {
    text = text.slice(0, removeStart) + text.slice(removeEnd)
  }
  return text
}

function declarationText(service: LanguageService, file: string) {
  // 单文件声明只写入内存。即便设置了 noEmit，第三个参数也会强制生成声明。
  const { outputFiles, diagnostics } = service.getEmitOutput(file, true, true)
  if (diagnostics.length === 0) return outputFiles.find(({ name }) => /\.d\.[cm]?ts$/.test(name))?.text
}

export function checkRemovals<T extends Removal>(
  service: LanguageService,
  file: string,
  originalText: string,
  removals: readonly T[],
  update: (text: string) => void
) {
  const kept = new Map<T, string>()
  if (removals.length === 0) return kept
  const before = declarationText(service, file)
  if (before === undefined) {
    for (const removal of removals) kept.set(removal, 'declaration-unavailable')
    return kept
  }

  const accepted: T[] = []
  function check(batch: readonly T[]) {
    update(removeAnnotations(originalText, [...accepted, ...batch]))
    const diagnostic = [...service.getSyntacticDiagnostics(file), ...service.getSemanticDiagnostics(file)].find(
      ({ code }) => !UNUSED_CODES.has(code)
    )
    const after = diagnostic ? undefined : declarationText(service, file)
    const [first] = batch
    if (after === before) {
      accepted.push(...batch)
    } else if (first && batch.length === 1) {
      kept.set(
        first,
        diagnostic
          ? `combined-diagnostic TS${diagnostic.code}`
          : after === undefined
            ? 'declaration-unavailable'
            : 'public-declaration-changed'
      )
    } else {
      // 仅复查失败的批次；拆分时保留已通过检查的移除项。
      const half = Math.floor(batch.length / 2)
      check(batch.slice(0, half))
      check(batch.slice(half))
    }
  }
  check(removals)
  return kept
}
