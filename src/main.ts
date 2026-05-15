import LiteWiki from '#lite-wiki'

console.info(
  `LiteWiki 启动完成。已装载 ${LiteWiki.listComponents().length} 个组件，` +
  `发现 ${LiteWiki.listPlugins().length} 个插件。`,
)