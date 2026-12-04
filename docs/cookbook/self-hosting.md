# 自托管 lite-wiki

目标：用现有 Wiki 界面在线保存，仍能迁入和下载独立 HTML。需要 Node.js 26、pnpm，以及一个仓库之外、仅服务用户可读写的持久化目录。

## 1. 构建并启动

在仓库根运行：

```sh
pnpm install
pnpm build
pnpm serve --data-dir ../lite-wiki-data
```

打开 `http://127.0.0.1:8080`（可用 `--port` 改端口），编辑文档并点「应用更改」。等待「已保存到服务器」，刷新后确认修改仍在。正常运行的后端只监听 `127.0.0.1`；它不提供登录。要更新应用，重新构建后用原数据目录重启，不能再次运行 `--import-html`。

首次启动若要从已有 lite-wiki 单文件导入，改用：

```sh
pnpm serve --data-dir ../lite-wiki-data --import-html ../old-wiki.html
```

请选择还没有 `wiki.sqlite` 的目录。只导入你信任的 HTML：服务端不会运行导入文件的脚本，但 MDX 和组件仍会在浏览器中执行。已有插件不会迁入。导入范围和大小限制见[服务端契约](../subsystems/self-hosted.md#内容边界)。

## 2. 通过 HTTPS 私有访问

将域名指向服务主机，由同一主机上的 Caddy 提供 HTTPS。启动服务时明确配置对外源地址：

```sh
pnpm serve --data-dir ../lite-wiki-data --origin https://wiki.example.com
```

运行 `caddy hash-password` 生成密码哈希，为 Caddy 进程配置 `LITE_WIKI_PASSWORD_HASH`，然后使用类似下面的 Caddyfile：

```caddyfile
wiki.example.com {
    basic_auth {
        wiki {$LITE_WIKI_PASSWORD_HASH}
    }
    reverse_proxy 127.0.0.1:8080
}
```

替换示例域名；反代须保留外部 `Host`，并用同一规则保护页面和 `/api/v1/wiki`。不要把回环端口转发到公网，也不要将 Wiki 部署到 URL 子路径。验证未登录访问上述两个地址都会要求认证，再登录确认可保存。

## 3. 备份和恢复

停止服务并等进程退出，备份数据目录中的 `wiki.sqlite`。恢复时先停服务，保留现有数据的备份，将备份的 SQLite 文件放到持久化目录后用原参数启动。启动后检查文档、组件和图片；其他已打开的页面需要刷新。

想带走可编辑副本时也可点「下载 HTML」，在不连接服务器的情况下打开。若界面报版本冲突，可先下载当前副本，再刷新并手动带回需要的改动。
