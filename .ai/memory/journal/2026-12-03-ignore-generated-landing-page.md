# 忽略生成的产品介绍页

- date: 2026-12-03
- confirmed: 2026-12-03 用户确认 `doc/index.html` 加入 `.gitignore` 并取消 Git 跟踪符合预期；确认已说明该删除暂存、但尚未提交。
- intent: 用户指出 `index.html` 是生成文件，提交时应忽略，避免与 `index.template.html` 重复维护。
- files:
  - `.gitignore`: 忽略 `doc/index.html`。
  - `doc/index.html`: 从 Git 索引移除但保留本地生成文件。
  - `.ai/memory/active.md`: 记录完成状态与用户确认。
- data: GitHub Pages 产品介绍页的本地构建产物；Release workflow 仍会从模板生成并部署它。
- validation: `npm run generate:landing-page` 成功；`node --test tests/landing-page.test.mjs` 6/6 通过；`git check-ignore -v doc/index.html` 命中；本地文件存在；`git diff --check` 通过。
- pitfalls: `.gitignore` 不会影响已跟踪文件；需同时从 Git 索引移除。`git rm --cached` 会暂存删除，但不删除工作区文件。
- follow-ups: 用户提交时包含 `.gitignore` 变更与 `doc/index.html` 的取消跟踪删除；Release workflow 会在发布任务中重新生成 Pages 产物。
