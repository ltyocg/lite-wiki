import ts from '@typescript/typescript6'
import fs from 'node:fs'
import path from 'node:path'
import { checkRemovals, removeAnnotations, typeChangeReason, UNUSED_CODES } from './checks.ts'
import { createProjectService, loadProject } from './project.ts'

const argv = process.argv
const paramsOnly = argv.includes('--params-only')
const includeParams = argv.includes('--params') || paramsOnly
const apply = argv.includes('--apply')
const verbose = argv.includes('--verbose')
const onlyArg = argv.find((a) => a.startsWith('--only='))
const only = onlyArg ? onlyArg.slice('--only='.length) : null
const reportArg = argv.find((a) => a.startsWith('--report='))
const reportPath = reportArg ? reportArg.slice('--report='.length) : null

const { files, options } = loadProject(argv)
const service = createProjectService(files, options)
const { ls } = service

type CandidateNode =
  | ts.FunctionLikeDeclaration
  | ts.VariableDeclaration
  | ts.PropertyDeclaration
  | ts.ParameterDeclaration

interface Candidate {
  id: number
  kind: 'return' | 'var' | 'prop' | 'param' | 'paramDefault'
  node: CandidateNode
  anchor: number
  removeStart: number
  removeEnd: number
  line: number
  typeText: string
  aliasName: string
  originalType: string
}

const isReturnTarget = (node: ts.Node) =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node) ||
  ts.isMethodDeclaration(node) ||
  ts.isGetAccessorDeclaration(node)

let nextId = 0

const extractCandidates = (sf: ts.SourceFile, checker: ts.TypeChecker, includeParams: boolean, paramsOnly: boolean) => {
  const list: Candidate[] = []
  const add = (
    kind: Candidate['kind'],
    node: CandidateNode,
    typeNode: ts.TypeNode | undefined,
    anchorNode: ts.Node
  ) => {
    if (!typeNode) return
    if (ts.isTypePredicateNode(typeNode)) return
    const start = typeNode.getStart(sf)
    let colon = start - 1
    while (colon > 0 && /\s/.test(sf.text.charAt(colon))) colon--
    if (sf.text[colon] !== ':') {
      const between = sf.text.slice(anchorNode.end, start)
      const idx = between.lastIndexOf(':')
      if (idx < 0) return
      colon = anchorNode.end + idx
    }
    const id = nextId++
    list.push({
      id,
      kind,
      node,
      anchor: anchorNode.getStart(sf),
      removeStart: colon,
      removeEnd: typeNode.end,
      line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
      typeText: typeNode.getText(sf),
      aliasName: `__LW_Removed_${id}`,
      originalType: checker.typeToString(
        checker.getTypeFromTypeNode(typeNode),
        undefined,
        ts.TypeFormatFlags.NoTruncation
      )
    })
  }
  const visit = (n: ts.Node) => {
    if (!paramsOnly) {
      if (isReturnTarget(n) && n.body) {
        add('return', n, n.type, n)
      }
      if (ts.isVariableDeclaration(n) && n.type && n.initializer) {
        add('var', n, n.type, n.name)
      }
      if (ts.isPropertyDeclaration(n) && n.type && n.initializer) {
        add('prop', n, n.type, n.name)
      }
    }
    if (includeParams && ts.isParameter(n) && n.type && n.name.getText(sf) !== 'this') {
      const parent = n.parent
      const hasBody =
        parent &&
        (isReturnTarget(parent) || ts.isConstructorDeclaration(parent) || ts.isSetAccessorDeclaration(parent)) &&
        parent.body
      if (hasBody && !ts.isParameterPropertyDeclaration(n, parent)) {
        if (n.initializer) add('paramDefault', n, n.type, n.name)
        else add('param', n, n.type, n.name)
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return list
}

const buildNodeMaps = (sf: ts.SourceFile) => {
  const ret = new Map<number, ts.FunctionLikeDeclaration>()
  const vars = new Map<number, ts.VariableDeclaration>()
  const props = new Map<number, ts.PropertyDeclaration>()
  const params = new Map<number, ts.ParameterDeclaration>()
  const aliases = new Map<string, ts.TypeAliasDeclaration>()
  const visit = (n: ts.Node) => {
    if (isReturnTarget(n) && n.body) {
      ret.set(n.getStart(sf), n)
    }
    if (ts.isVariableDeclaration(n)) vars.set(n.name.getStart(sf), n)
    if (ts.isPropertyDeclaration(n)) props.set(n.name.getStart(sf), n)
    if (ts.isParameter(n)) params.set(n.name.getStart(sf), n)
    if (ts.isTypeAliasDeclaration(n)) aliases.set(n.name.text, n)
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return { ret, vars, props, params, aliases }
}

const candidateNode = (maps: ReturnType<typeof buildNodeMaps>, c: Candidate) => {
  if (c.kind === 'return') return maps.ret.get(c.anchor)
  if (c.kind === 'var') return maps.vars.get(c.anchor)
  if (c.kind === 'prop') return maps.props.get(c.anchor)
  return maps.params.get(c.anchor)
}

const applySpaces = (text: string, removals: readonly Candidate[]) => {
  let out = text
  for (const r of removals) {
    const chunk = out.slice(r.removeStart, r.removeEnd).replace(/[^\n]/g, ' ')
    out = out.slice(0, r.removeStart) + chunk + out.slice(r.removeEnd)
  }
  return out
}

const inferredTypeOf = (checker: ts.TypeChecker, node: CandidateNode) => {
  if (ts.isFunctionLike(node)) {
    const sig = checker.getSignatureFromDeclaration(node)
    return sig?.getReturnType()
  }
  return checker.getTypeAtLocation(node.name)
}

const findNodeAt = (sf: ts.SourceFile, pos: number) => {
  let best: ts.Node | undefined
  const visit = (n: ts.Node) => {
    const start = n.getStart(sf)
    if (start <= pos && pos < n.end) {
      best = n
      ts.forEachChild(n, (child) => {
        if (child.getStart(sf) <= pos && pos < child.end) visit(child)
      })
    }
  }
  visit(sf)
  return best
}

const findIdentifierAt = (node: ts.Node) => {
  let n = node
  while (n) {
    if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) return n
    n = n.parent
  }
  return undefined
}

type CandidatesByAnchor = Record<'varByName' | 'paramByName' | 'propByName' | 'retByStart', Map<number, Candidate>>

const mapDiagnosticToCandidates = (
  sf: ts.SourceFile,
  checker: ts.TypeChecker,
  diag: ts.Diagnostic,
  mapsByAnchor: CandidatesByAnchor,
  activeSet: ReadonlySet<Candidate>
) => {
  const matched = new Set<Candidate>()
  const pos = diag.start ?? 0
  const nodeAt = findNodeAt(sf, pos)
  const ident = nodeAt ? findIdentifierAt(nodeAt) : undefined
  if (!ident) return []
  let symbol = checker.getSymbolAtLocation(ident)
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
    try {
      symbol = checker.getAliasedSymbol(symbol)
    } catch {}
  }
  const decls = symbol ? (symbol.valueDeclaration ? [symbol.valueDeclaration] : (symbol.declarations ?? [])) : []
  for (const decl of decls) {
    let target: ts.Node = decl
    if (ts.isBindingElement(target)) {
      let up: ts.Node = target.parent
      while (up && (ts.isBindingElement(up) || ts.isObjectBindingPattern(up) || ts.isArrayBindingPattern(up)))
        up = up.parent
      target = up
    }
    if (!target) continue
    let c: Candidate | undefined
    if (ts.isVariableDeclaration(target)) {
      c = mapsByAnchor.varByName.get(target.name.getStart(sf))
      if (c && activeSet.has(c)) matched.add(c)
      const init = target.initializer
      if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
        c = mapsByAnchor.retByStart.get(init.getStart(sf))
        if (c && activeSet.has(c)) matched.add(c)
      }
    } else if (ts.isParameter(target)) {
      c = mapsByAnchor.paramByName.get(target.name.getStart(sf))
      if (c && activeSet.has(c)) matched.add(c)
    } else if (ts.isPropertyDeclaration(target)) {
      c = mapsByAnchor.propByName.get(target.name.getStart(sf))
      if (c && activeSet.has(c)) matched.add(c)
      const init = target.initializer
      if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
        c = mapsByAnchor.retByStart.get(init.getStart(sf))
        if (c && activeSet.has(c)) matched.add(c)
      }
    } else if (isReturnTarget(target)) {
      c = mapsByAnchor.retByStart.get(target.getStart(sf))
      if (c && activeSet.has(c)) matched.add(c)
    }
  }
  return [...matched]
}

const buildModified = (originalText: string, activeList: readonly Candidate[]) => {
  const base = applySpaces(originalText, activeList)
  let appended = base
  const aliasRanges: { c: Candidate; start: number; end: number }[] = []
  if (activeList.length > 0) {
    appended += '\n'
    for (const c of activeList) {
      const line = `type ${c.aliasName} = ${c.typeText};\n`
      const start = appended.length
      appended += line
      aliasRanges.push({ c, start, end: appended.length })
    }
  }
  return { text: appended, appendedStart: base.length, aliasRanges }
}

const failureDiagnostics = (diags: readonly ts.Diagnostic[], appendedStart: number) =>
  diags.filter((d) => {
    if (d.start === undefined) return false
    if (d.start >= appendedStart) return false
    if (UNUSED_CODES.has(d.code)) return false
    return true
  })

const analyzeLocalCandidate = (file: string, c: Candidate, originalText: string) => {
  const node = c.node
  const positions: number[] = []
  const tryBody = (fn: ts.FunctionLikeDeclaration) => {
    if (fn.body && ts.isBlock(fn.body)) positions.push(fn.body.end - 1)
  }
  if (isReturnTarget(node)) {
    tryBody(node)
  } else if (ts.isParameter(node) && node.parent && isReturnTarget(node.parent)) {
    tryBody(node.parent)
  }
  let cur = node.parent
  while (cur) {
    if (ts.isBlock(cur)) positions.push(cur.end - 1)
    else if (ts.isSourceFile(cur)) positions.push(originalText.length)
    cur = cur.parent
  }
  const uniquePositions = [...new Set(positions)]
  const spaced = applySpaces(originalText, [c])
  const localAliasName = `__LW_Local_Orig_${c.id}`
  for (const pos of uniquePositions) {
    const injection = `\n  type ${localAliasName} = ${c.typeText};\n`
    const modified = spaced.slice(0, pos) + injection + spaced.slice(pos)
    const p = service.update(file, modified)
    const modSf = p.getSourceFile(file)
    const checker = p.getTypeChecker()
    if (!modSf) continue
    const maps = buildNodeMaps(modSf)
    const aliasNode = maps.aliases.get(localAliasName)
    if (!aliasNode) continue
    const diags = [...ls.getSyntacticDiagnostics(file), ...ls.getSemanticDiagnostics(file)]
    const aliasStart = aliasNode.getStart(modSf)
    const aliasEnd = aliasNode.end
    const aliasDiags = diags.filter(
      (d) => d.start !== undefined && d.start >= aliasStart && d.start < aliasEnd && !UNUSED_CODES.has(d.code)
    )
    if (aliasDiags.length > 0) continue
    const node2 = candidateNode(maps, c)
    if (!node2) {
      service.restore(file)
      return { remove: false, reason: 'local-missing-node' } as const
    }
    const otherDiags = diags.filter((d) => {
      if (d.start === undefined) return false
      if (UNUSED_CODES.has(d.code)) return false
      if (d.start >= aliasStart && d.start < aliasEnd) return false
      return true
    })
    const [first] = otherDiags
    if (first) {
      const line = first.file ? first.file.getLineAndCharacterOfPosition(first.start ?? 0).line + 1 : 0
      service.restore(file)
      return {
        remove: false,
        reason: `local-diagnostic TS${first.code}@${line}: ${ts.flattenDiagnosticMessageText(first.messageText, ' ').slice(0, 120)}`
      } as const
    }
    const inferred = inferredTypeOf(checker, node2)
    if (!inferred) {
      service.restore(file)
      return { remove: false, reason: 'local-no-inferred' } as const
    }
    const originalType = checker.getTypeFromTypeNode(aliasNode.type)
    const inferredStr = checker.typeToString(inferred, undefined, ts.TypeFormatFlags.NoTruncation)
    const reason = typeChangeReason(checker, originalType, inferred, c.originalType, inferredStr)
    service.restore(file)
    return reason ? ({ remove: false, reason: `local-${reason}` } as const) : ({ remove: true } as const)
  }
  service.restore(file)
  return { remove: false, reason: 'local-alias-error' } as const
}

const analyzeFile = (file: string, includeParams: boolean, paramsOnly: boolean) => {
  const program = service.getProgram()
  const checker = program.getTypeChecker()
  const sf = program.getSourceFile(file)
  if (!sf || sf.isDeclarationFile) return undefined
  const candidates = extractCandidates(sf, checker, includeParams, paramsOnly)
  if (candidates.length === 0) return undefined
  const originalText = service.originalText(file)
  const active = new Set(candidates)
  const kept = new Map<Candidate, string>()
  const keep = (c: Candidate, reason: string) => {
    if (active.has(c)) {
      active.delete(c)
      kept.set(c, reason)
    }
  }
  let iterations = 0
  const localRetry: Candidate[] = []
  const unresolved: { line: number; code: number; message: string }[] = []
  const update = (text: string) => service.update(file, text)
  const getDiags = (appendedStart: number) => {
    const all = [...ls.getSyntacticDiagnostics(file), ...ls.getSemanticDiagnostics(file)]
    return { all, failures: failureDiagnostics(all, appendedStart) }
  }
  for (; iterations < 10; iterations++) {
    const activeList = [...active]
    const built = buildModified(originalText, activeList)
    const p = update(built.text)
    const modSf = p.getSourceFile(file)
    const modChecker = p.getTypeChecker()
    if (!modSf) {
      for (const c of activeList) keep(c, 'missing-sf')
      break
    }
    const maps = buildNodeMaps(modSf)
    const mapsByAnchor: CandidatesByAnchor = {
      varByName: new Map(),
      paramByName: new Map(),
      propByName: new Map(),
      retByStart: new Map()
    }
    for (const c of candidates) {
      if (c.kind === 'var') mapsByAnchor.varByName.set(c.anchor, c)
      else if (c.kind === 'prop') mapsByAnchor.propByName.set(c.anchor, c)
      else if (c.kind === 'param' || c.kind === 'paramDefault') mapsByAnchor.paramByName.set(c.anchor, c)
      else if (c.kind === 'return') mapsByAnchor.retByStart.set(c.anchor, c)
    }
    const { all: diags, failures } = getDiags(built.appendedStart)
    let changed = false
    for (const { start, code } of diags) {
      if (start === undefined || start < built.appendedStart) continue
      if (UNUSED_CODES.has(code)) continue
      const range = built.aliasRanges.find((r) => start >= r.start && start < r.end)
      if (range && active.has(range.c)) {
        keep(range.c, `alias-error TS${code}`)
        localRetry.push(range.c)
        changed = true
      }
    }
    for (const c of activeList) {
      if (!active.has(c)) continue
      const node = candidateNode(maps, c)
      if (!node) {
        keep(c, 'missing-node')
        changed = true
        continue
      }
      const aliasNode = maps.aliases.get(c.aliasName)
      if (!aliasNode) {
        keep(c, 'missing-alias')
        changed = true
        continue
      }
      const inferred = inferredTypeOf(modChecker, node)
      if (!inferred) {
        keep(c, 'no-inferred-type')
        changed = true
        continue
      }
      const originalType = modChecker.getTypeFromTypeNode(aliasNode.type)
      const inferredStr = modChecker.typeToString(inferred, undefined, ts.TypeFormatFlags.NoTruncation)
      const reason = typeChangeReason(modChecker, originalType, inferred, c.originalType, inferredStr)
      if (reason) {
        keep(c, reason)
        changed = true
      }
    }
    if (changed) continue
    const [firstFailure] = failures
    if (firstFailure) {
      const culprits = new Set<Candidate>()
      const unmapped = []
      for (const d of failures) {
        const cs = mapDiagnosticToCandidates(modSf, modChecker, d, mapsByAnchor, active)
        if (cs.length === 0) unmapped.push(d)
        else for (const c of cs) culprits.add(c)
      }
      if (culprits.size > 0) {
        for (const c of culprits) keep(c, `diagnostic TS${firstFailure.code}`)
        changed = true
        continue
      }
      if (unmapped.length > 0) {
        const diagPositions = failures.map((d) => d.start ?? 0)
        const containsDiag = (c: Candidate) => {
          const node = candidateNode(maps, c)
          if (!node) return false
          const start = node.getStart(modSf)
          return diagPositions.some((pos) => start <= pos && pos < node.end)
        }
        const ordered = [...active].sort((a, b) => Number(containsDiag(b)) - Number(containsDiag(a)))
        let currentActive = new Set(active)
        let currentCount = failures.length
        let progress = true
        while (progress && currentCount > 0) {
          progress = false
          for (const c of ordered) {
            if (!currentActive.has(c)) continue
            const testActive = [...currentActive].filter((x) => x !== c)
            const tb = buildModified(originalText, testActive)
            update(tb.text)
            const { failures: testFailures } = getDiags(tb.appendedStart)
            if (testFailures.length < currentCount) {
              keep(c, `greedy-diagnostic TS${firstFailure.code}`)
              currentActive.delete(c)
              currentCount = testFailures.length
              progress = true
              if (currentCount === 0) break
            }
          }
        }
        if (currentCount > 0) {
          for (const c of Array.from(currentActive)) keep(c, 'fallback-diagnostic')
          unresolved.push({
            line: firstFailure.file
              ? firstFailure.file.getLineAndCharacterOfPosition(firstFailure.start ?? 0).line + 1
              : 0,
            code: firstFailure.code,
            message: ts.flattenDiagnosticMessageText(firstFailure.messageText, ' ')
          })
        }
        changed = true
        continue
      }
    }
    if (!changed) break
  }
  if (active.size > 0 && iterations >= 10) {
    for (const c of Array.from(active)) keep(c, 'max-iterations')
  }
  service.restore(file)
  for (const c of localRetry) {
    if (!kept.has(c)) continue
    const res = analyzeLocalCandidate(file, c, originalText)
    if (res.remove) {
      kept.delete(c)
      active.add(c)
    } else {
      kept.set(c, res.reason)
    }
  }
  for (const [c, reason] of checkRemovals(ls, file, originalText, [...active], update)) keep(c, reason)
  service.restore(file)
  const removed = candidates.filter((c) => !kept.has(c))
  return {
    file: path.relative(process.cwd(), file).replace(/\\/g, '/'),
    candidates: candidates.length,
    removedCandidates: removed,
    removed: removed.map((c) => ({ line: c.line, kind: c.kind, originalType: c.originalType })),
    kept: candidates.flatMap((c) => {
      const reason = kept.get(c)
      return reason === undefined ? [] : [{ line: c.line, kind: c.kind, originalType: c.originalType, reason }]
    }),
    unresolved,
    iterations
  }
}

const results = []
let written = 0
for (const file of files) {
  if (only && !file.includes(only)) continue
  const r = analyzeFile(file, includeParams, paramsOnly)
  if (!r) continue
  results.push(r)
  if (apply && r.removedCandidates.length > 0) {
    const out = removeAnnotations(service.originalText(file), r.removedCandidates)
    fs.writeFileSync(file, out)
    written++
  }
}

const summary = {
  files: results.length,
  candidates: results.reduce((s, r) => s + r.candidates, 0),
  removed: results.reduce((s, r) => s + r.removed.length, 0),
  kept: results.reduce((s, r) => s + r.kept.length, 0),
  unresolved: results.flatMap((r) => r.unresolved.map((u) => ({ file: r.file, ...u })))
}
console.log(summary)
const reasons: Record<string, number> = {}
for (const r of results) {
  for (const k of r.kept) {
    const base = k.reason.split(/:|\(| TS/, 1)[0] ?? ''
    reasons[base] = (reasons[base] ?? 0) + 1
  }
}
console.log('kept reasons', reasons)
if (verbose) {
  for (const r of results) {
    for (const c of r.removed) console.log(`REMOVE ${r.file}:${c.line} [${c.kind}] ${c.originalType}`)
    for (const k of r.kept) console.log(`KEEP   ${r.file}:${k.line} [${k.kind}] ${k.reason}`)
  }
}
if (apply) console.log('written files', written)
if (reportPath) {
  fs.writeFileSync(
    reportPath,
    JSON.stringify(
      results.map(({ removedCandidates: _removedCandidates, ...rest }) => rest),
      null,
      2
    )
  )
}
