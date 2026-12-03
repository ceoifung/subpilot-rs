# 公开仓库与 GitHub Pages 配置

- date: 2026-12-03
- confirmed: 2026-12-03 用户确认仓库 Public、Pages 使用 GitHub Actions，且发布 artifact 只包含 `doc/index.html`。
- intent: 用户要求使用 `gh` 将 `ceoifung/subpilot-rs` 改为 Public、选择 GitHub Actions，并明确强调 Pages “只上传 doc 里面的 index.html”。
- files:
  - `.github/workflows/release.yml`: 生成页面后只复制 `doc/index.html` 到 `pages-artifact/`，断言目录仅一个文件，再上传该目录。
  - `.gitignore`: 忽略 Pages staging 目录。
  - `.ai/memory/active.md`: 记录配置完成及部署前置条件。
- data: GitHub 仓库 visibility 与 Pages build source 通过 `gh` 更新；站点 URL 为 `https://ceoifung.github.io/subpilot-rs/`。
- validation: `gh repo view` 确认为 PUBLIC；Pages API 确认 `build_type=workflow`、`public=true`；`git diff --check` 通过；工作流 staging 目录复制后断言恰有一个文件。当前 HEAD 常见凭据格式扫描无命中（非完整安全审计）。
- pitfalls: Pages artifact 输入需要目录，因此先创建独立 staging 目录再上传；`path: doc` 会把其他文档一并发布，不符合本任务范围。
- follow-ups: `844c9d7` 与 `e9b2f73` 已推送到 `origin/main`。Pages job 在 `v*` tag 发布成功后部署；推送到 `main` 本身不会触发 Release/Pages 部署。
