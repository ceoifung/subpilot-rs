# 修复开发端口1430无法绑定

- date: 2026-10-15（Asia/Shanghai）
- intent: 用户想自己启动桌面程序，tauri dev因Vite端口1430已占用而失败。
- files: vite.config.js server.port与src-tauri/tauri.conf.json build.devUrl同步改为17430，strictPort保留。
- data: WSL Ubuntu-24.04 mirrored网络；Windows IPv4/IPv6保留端口均含1349..1448；1430无可见监听进程但实际bind返回EADDRINUSE。
- validation: 17430的127.0.0.1与::1实际bind/release通过；后台createServer读取项目Vite配置，按Tauri devUrl请求返回HTTP200和播放器HTML；finally关闭服务器，ss确认17430无监听；未启动窗口、未结束用户进程、未修改全局WSL或Windows保留范围。
- pitfalls: ss/netstat没有监听不能证明端口可绑定；WSL镜像网络还需查Windows excludedportrange并实际bind。不要盲目kill进程或仅改Vite让Tauri仍访问旧端口。
- follow-ups: 用户重跑原启动命令即可，播放器真实渲染验收仍待用户进行。
- sources: https://github.com/microsoft/WSL/blob/master/doc/docs/technical-documentation/localhost.md

distilled: 2026-10-15
