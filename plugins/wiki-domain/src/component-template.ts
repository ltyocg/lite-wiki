export function createInitialComponentSource(title: string): string {
  return `export default function ${getComponentExportName(title)}() {
  return (
    <div />
  )
}`
}

export function getComponentExportName(title: string): string {
  const name = title.trim()
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) || reservedComponentNames.has(name)) {
    throw new Error(`Component title cannot produce a valid function name: ${title}`)
  }
  return name
}

const reservedComponentNames = new Set([
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'let',
  'new',
  'null',
  'package',
  'private',
  'protected',
  'public',
  'return',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield'
])
