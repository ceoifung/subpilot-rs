# Pages 部署被环境分支策略拒绝（v0.2.3）

- date: 2026-12-04
- intent: 用户询问为什么 v0.2.3 发布流程里 Pages 发布失败。
- finding: 运行 47081233395 的 `pages` job 在 2 秒内失败，steps 为空；annotation 为 `Tag "v0.2.3" is not allowed to deploy to github-pages due to environment protection rules.` / `The deployment was rejected or didn't satisfy other protection rules.`
- root-cause: workflow 的 `pages` job 声明 `environment: github-pages`，而该环境的 deployment branch policy 是 custom，且只允许 `main` branch（`gh api repos/ceoifung/subpilot-rs/environments/github-pages/deployment-branch-policies` 返回 `[{"name":"main","type":"branch"}]`）。tag 推送触发的部署 ref 是 `v0.2.3`，不匹配 `main`，因此 GitHub 在 job 任何步骤运行前就拒绝。
- impact: Release v0.2.3 本身成功（12 个资产，含 latest-cpu/gpu.json）；`pages` job 有 `continue-on-error: true`，所以整个 workflow 显示 success，容易误判。站点 `https://ceoifung.github.io/subpilot-rs/` 仍 404，因为没有一次成功部署（v0.2.2 构建失败，v0.2.3 被环境规则拒绝）。
- fix-options: 在 github-pages 环境增加 tag 规则 `v*`（Settings → Environments → github-pages → Deployment branches and tags → Add rule → Tag → `v*`；或 API `POST .../environments/github-pages/deployment-branch-policies` with `{"name":"v*","type":"tag"}`）。改完可通过重跑 v0.2.3 的 pages job 或在 main 上重新触发验证。
- executed: 用户确认后已通过 API 增加 tag 规则 `v*`（id 69436857），环境现有 `main` branch + `v*` tag 两条规则。
- pitfall: `gh run rerun <run-id> --job <id>` 会连带重跑依赖 job（help 里写了 including dependencies），所以 attempt 2 实际把四路 build 与 publish 也重跑了，只是代码/tag 未变、Release 资产被同版本重建覆盖。若只想跑 Pages 逻辑，应改用独立 workflow 或在 UI 上确认仅重跑目标 job 的行为。
- files: 无代码改动；仅 GitHub 环境设置与运行重跑。
