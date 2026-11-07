# plugins/tiddlywiki-shell

独立 Application Shell 插件。

## 约定

- Shell 经 Core 插件规范消费（Core 实际消费的扩展与启动/停止通知，见根 AGENTS.md「插件与资源身份」）。
- 插件自身的服务、命令、事件和 API 形状自由定义，使用方通过公开文件直接 import。
