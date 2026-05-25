import {createRuntimeApi, type LiteWikiComponent} from '../boot/runtime-common.ts'

const componentTypes = new Map<string, string>([
  ['.css', 'text/css'],
  ['.json', 'application/json'],
  ['.ts', 'application/javascript'],
  ['.tsx', 'application/javascript'],
  ['.txt', 'text/plain'],
])

const sourceModules = import.meta.glob(
  [
    './**/*.{css,json,ts,tsx,txt}',
    '!./dev-runtime.ts',
    '!./env.d.ts',
    '!./styles/tailwind.css',
  ],
  {
    eager: true,
    import: 'default',
    query: '?raw',
  },
) as Record<string, string>

const components: LiteWikiComponent[] = [
  ...Object.entries(sourceModules)
  .map(([relativePath, text]) => {
    const normalizedPath = relativePath.slice(2)
    const extension = normalizedPath.slice(normalizedPath.lastIndexOf('.'))
    const type = componentTypes.get(extension)

    if (!type) {
      throw new Error(`Unsupported LiteWiki component type: ${normalizedPath}`)
    }

    return {
      path: `$:/${normalizedPath.replace(/\.tsx?$/, '.js')}`,
      text,
      type,
    }
  }),
]
  .sort((left, right) => left.path.localeCompare(right.path))

const LiteWiki = createRuntimeApi({
  componentMap: new Map(components.map((component) => [component.path, component])),
  components,
})

export type {
  LiteWikiComponent,
  LiteWikiRuntime,
} from '../boot/runtime-common.ts'

export default LiteWiki
