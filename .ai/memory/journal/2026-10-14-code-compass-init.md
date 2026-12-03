# code-compass 项目初始化

- date: 2026-10-14
- intent: 用户明确要求“用 code-compass 初始化这个项目”，让后续会话直接定位代码并保留上下文。
- files:
  - `AGENTS.md`: 新增短路由，约定先读 code-map / active，再按需查规则和历史。
  - `.ai/index/code-map.md`, `.ai/index/faq.md`: 建立 main 模块地图和 FAQ 骨架。
  - `.ai/rules/coding.md`: 记录技术基线、验证边界、分支和产物识别约定。
  - `.ai/memory/active.md`, `decisions.md`, `progress.md`: 保存当前状态、决策、Stage 0 审计。
  - `.ai/memory/journal/2026-10-14-main-gpu-audit.md`: 追记已验证故障和本地运行证据。
- data: 基线 main / fd81bdc；未恢复 Android stash，未改业务代码，未提交 Git。
- pitfalls: `src-tauri/gen/android/` 和 `tests/` 的未跟踪残留不是 main 的已实现模块；ml_bridge 未被 mod 声明；旧 CONTEXT 的状态不适合作为当前地图依据。
- decision-links: D-001、D-003。
- validation: 自检通过：9 个初始化文件、11 个模块、各模块不超过 8 行、active 16 行、AGENTS 17 行，索引源文件路径有效；独立 Reviewer verdict=pass，无 P0/P1 或实质 P2；核验现存 GPU 日志与符号来源，未重跑应用。原有跟踪文件与 stash 均保留。
- follow-ups: 后续新增/删除/重命名源码或切换分支时核对路由；未蒸馏 journal 达 5 条再蒸馏。
- distilled: 2026-12-02
