# GitHub 网站反向代理

基于腾讯 EdgeOne Makers 的 Edge Functions。代理根路径显示 GitHub 首页，仓库、文件、议题和 Release 等公开页面沿用 GitHub 的网址路径。常用静态资源、Raw 文件、源码归档和 Release 附件通过代理域名加载。下载采用流式转发，`HEAD` 和 `Range` 由 GitHub 上游处理。

代理以匿名只读方式访问 GitHub。登录和注册链接打开 GitHub 官方域名，浏览器 Cookie 和 Authorization 请求头不会转发。页面引用的第三方服务仍从各自的域名加载。

## 本地验证

需要 Node.js 22 或更新版本，本机需能连接 GitHub 及其资源域名。

```bash
npm run dev
```

浏览器打开 `http://127.0.0.1:8788/` 查看首页，打开 `http://127.0.0.1:8788/octocat/Hello-World` 查看示例仓库。可以在另一个终端验证 Raw 文件和源码 ZIP 下载。

```bash
curl -fL http://127.0.0.1:8788/octocat/Hello-World/raw/refs/heads/master/README
curl -fL -o Hello-World.zip \
  http://127.0.0.1:8788/octocat/Hello-World/archive/refs/heads/master.zip
```

## 部署到 EdgeOne Makers

```bash
npm run build
npx edgeone login
npx edgeone makers deploy ./dist -n github-website-proxy
```

将 `github-website-proxy` 换成你的项目名。CLI 会上传 `dist/` 中的静态文件和 Edge Functions。部署完成后打开控制台提供的 HTTPS 域名即可访问。使用相同的项目名可更新已有的 CLI 直传项目。[EdgeOne CLI 文档](https://pages.edgeone.ai/zh/document/edgeone-cli)

`edge-functions/index.js` 接收首页请求，`edge-functions/[[default]].js` 处理其他页面。代理通过 `/_github/<host>/...` 转发白名单内的资源域名。
