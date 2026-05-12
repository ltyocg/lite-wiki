# 简介

LiteWiki 是受 TiddlyWiki 启发的单html文件文档系统

# LiteWiki 微内核

## 编译创建

将项目中的文件编译生成一个html文件

## 运行时原理

html 打开后，首先执行位于`<body>`标签的初始化 javascript 脚本：

```html

<body>
<script class="lite-wiki-components-store" type="application/json">
<!--LiteWiki 的所有组件数据（数组格式）->
</script>
<script type="module">
const components = JSON.parse(document.querySelector('script.lite-wiki-components-store[type="application/json"]').textContent)
const imports = buildImports(components)
appendImportmap({imports})

function buildImports(components) {
  const imports = {}
  components
      .filter(o => o.type === 'application/javascript')
      .forEach(component => {
        imports[component.url] = URL.createObjectURL(new Blob([component.text], {type: component.type}))
      })
  return imports
}

function appendImportmap(children) {
  const scriptElement = document.createElement('script')
  scriptElement.type = 'importmap'
  scriptElement.text = JSON.stringify(children)
  document.head.appendChild(scriptElement)
  // importmap元素被加载后要移除掉，是为了保证html被浏览器另存为之后仍然能正常运行
  scriptElement.remove()
}
</script>
</body>
```