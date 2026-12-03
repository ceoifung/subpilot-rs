# 2026-12-03 产品介绍静态站与 tag 联动

## 背景

用户希望在打 tag 发布时，除四路构建和 Release 外，同时产出一个类似 `rddmwmddr.github.io/android-ad-cleaner` 的产品介绍页，放在 `doc/` 目录并可由 GitHub Pages 展示。参考站的结构是：大标题 + 版本信息 + 平台下载入口 + 特性列表 + 开源声明。

## 实现

- 新增 `doc/index.template.html`
  - 纯静态单页，无外部资源依赖；内联 CSS 与少量原生 JS。
  - 区块：Hero、`WHY SUBPILOT` 六项特性、`HOW IT WORKS` 三步、Windows/Linux 下载矩阵、首次升级提示、非商用协议页脚。
  - 内置 `zh` / `en` 字典与 `localStorage` 持久化语言切换。
  - 使用 `{{VERSION}}` / `{{DATE}}` / `{{TAG}}` / `{{REPO_URL}}` / 六个下载 URL 等占位符。
- 新增 `scripts/generate-landing-page.mjs`
  - 解析 `--version --tag --repo --date --template --out`。
  - 默认读取 `package.json` 版本，默认仓库 `ceoifung/subpilot-rs`，默认模板 `doc/index.template.html`，默认输出 `doc/index.html`。
  - 资产命名与 `release.yml` 收集逻辑一致：Windows `SubPilot-<v>-windows-x86_64-{cpu,gpu}-setup.exe`；Linux `SubPilot_<v>_amd64-{cpu,gpu}.{deb,AppImage}`。
  - 任何未替换占位符会抛错，避免把 `{{FOO}}` 带上线。
- `package.json` 增加 `npm run generate:landing-page` 便于本地重生成。
- `.github/workflows/release.yml`
  - 顶部注释更新为“四路构建 + 汇总发布 + Pages 产品介绍页”。
  - 新增 `pages` job：`needs: publish`，`permissions: contents: read / pages: write / id-token: write`，`environment: github-pages`。
  - 步骤：checkout → setup-node 20 → 解析 tag/version/date → 生成 `doc/index.html` → `configure-pages@v5` → `upload-pages-artifact@v3` → `deploy-pages@v4`。
  - 下载链接指向本次 tag 的具体 Release 资产，而不是静态 `/releases/latest`，减少缓存导致的错版风险。
- 新增 `tests/landing-page.test.mjs` 四项回归：占位符全替换、下载链接指向 tag 资产、中英切换与非商用声明存在、未知占位符会导致生成失败。

## 验证

- `npm test`：104/104 通过（新增 4 项）。
- `doc/index.html` 用 0.2.1 / v0.2.1 / 2026-12-03 生成，grep 无残留占位符，六个下载链接与 LICENSE 链接正确。
- `release.yml` 人工核对 `pages` job 缩进、`needs: publish`、权限与环境配置。

## 阻塞与后续

- 尝试用 `gh api POST repos/ceoifung/subpilot-rs/pages -f build_type=workflow` 启用 Pages，返回 422：`Your current plan does not support GitHub Pages for this repository.`
- 原因是仓库当前为 private 且账户套餐不支持私有仓库 Pages。公开仓库后需在 Settings → Pages 把 Build and deployment 设为 GitHub Actions；之后每次 tag 会自动部署。
- 为避免 Pages 未启用时把 tag workflow 标成失败，`pages` job 加了 `continue-on-error: true`；Release 已成功的情况下 workflow 仍显示成功，Pages 部署失败仅作为该 job 的提示。
- 预计公开后站点地址：`https://ceoifung.github.io/subpilot-rs/`。
- 如果未来 Release 资产命名改变，必须同步更新 `scripts/generate-landing-page.mjs` 的 assetUrl 映射，否则下载按钮会 404。
