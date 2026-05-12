export function assertNoDuplicateVirtualPaths(paths: string[]): void {
  const seen = new Set<string>()

  for (const virtualPath of paths) {
    if (seen.has(virtualPath)) {
      throw new Error(`发现重复的虚拟路径: ${virtualPath}`)
    }

    seen.add(virtualPath)
  }
}
