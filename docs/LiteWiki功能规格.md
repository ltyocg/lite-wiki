# 简介

LiteWiki 是受 TiddlyWiki 启发的单html文件文档系统

# LiteWiki 微内核

## 编译创建

将项目中的文件编译生成一个html文件，过程如下：

将src下面的所有`ts`和`tsx`文件编译成`js`，其他类型的文件比如txt、json等保持原样，内容记为`text`；
文件的所在的路径，通过 tsconfig.json 的路径别名转换为`$:/`开头的路径记为`path`（ts编译后，扩展名要变成js）；
记录当前文件的类型（以编译后的为准），比如`application/javascript`、`application/json`，记为`type`；
把上面得到的所有内容组装成一个对象`{text,path,type}`，每个文件一个，然后将所有的文件放到一个数组里，这个数组就是所有的组件数据；
将数组转换为json字符，作为`.lite-wiki-components-store`元素的内容：`<script class="lite-wiki-components-store" type="application/json">[...]</script>`

最后得到一个这样的html：

```html
<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8">
  <title>Title</title>
</head>
<body>
<script class="lite-wiki-components-store" type="application/json">
<!--LiteWiki 的所有组件数据（数组格式）->
</script>
<script type="module">
const components = JSON.parse(document.querySelector('script.lite-wiki-components-store[type="application/json"]').textContent)
const imports = buildImports(components)
appendImportmap({imports})
const scriptElement = document.createElement('script')
scriptElement.type = 'module'
scriptElement.src = imports['$:/main.js']
document.body.appendChild(scriptElement)

function buildImports(components) {
  const imports = {}
  components
      .filter(o => o.type === 'application/javascript')
      .forEach(component => {
        imports[component.path] = URL.createObjectURL(new Blob([component.text], {type: component.type}))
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
</html>
```

## 运行时原理

html 打开后，首先执行位于`<body>`标签的初始化 javascript 脚本

首先创建一个importmap
然后将`$:/main.js`作为`script`元素放入document，作为执行入口
