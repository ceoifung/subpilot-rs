# 2026-12-03 主题名截断修复 + 平台层收口

## 问题
用户截图反馈皮肤弹层里的名字显示不全（`极夜...`/`深海...`），并追问「确定全部用 Vue 重构了是吧」。

## 根因（CSS 泄漏，不是 Vue 问题）
`.topbar button { padding: 6px 10px; font-size: 12px }` 是**后代选择器**，命中了弹层内部的按钮：

- `.theme-card` 自己声明 `padding: 6px 4px; font-size: 11px`，但特异性 0,1,0 低于 `.topbar button` 的 0,1,1，
  于是实际变成 `12px` 字号 + `10px` 左右内边距。
- 量取结果：卡片宽 60.5px，名字可用宽度只剩 **38.5px**，而 4 个汉字需要 **48px** → 必然省略号。
- 同样被污染的还有 `.locale-option`（8px 内边距被顶成 6px）。

## 改动
- `.topbar button` → `.topbar > button`，只作用于顶栏直接子按钮；`.theme-toggle` 显式补回
  `padding: 6px 10px; font-size: 12px; border-radius: 8px`；`.tools-popover button` 显式补 `font-size: 12px`，
  保证收窄作用域后顶栏观感完全不变。
- `.theme-popover` 宽度 284 → **300px**，`.theme-card` 字号 11 → **12px**；名字可用宽度 54.5px ≥ 48px。
  保留 `text-overflow: ellipsis` 作为其他语言的兜底。

## 架构收口（回答「是否全部 Vue」）
审计结论与补齐项：
- 界面：12 个 `.vue` 组件 + `App.vue` 根容器，全部模板/事件/样式由组件拥有。
- `main.ts` 67 行，零 DOM 查询。
- **组件外唯一 DOM 写入**：`settings/mount.ts` 的 `reportBootFailure`——只在 Vue 挂载失败、没有任何组件实例时执行。
- 三个遗留 `.mjs`（`player-controller`、`model-loading`、`themes`）全部转成 `.ts`，补齐类型；Node 测试不再有
  `MODULE_TYPELESS_PACKAGE_JSON` 警告。
- `useWindowChrome.ts` 曾直接 `import '@tauri-apps/api/window'`，与「Tauri 只在桥接层」的约定冲突；
  新增 `src/platform/window.ts`（`getNativeWindow` / `cachedNativeWindow` / `setNativeWindowForTest`）收口，
  现在 `grep -r "@tauri-apps" src` 只命中 `src/platform/`。

## 验证
- Node **76/76**（新增 `tests/theme-picker-layout.test.mjs`：断言顶栏规则必须用 `>`、主题卡片自有 padding/字号、
  弹层宽度换算后可用宽度 ≥ 四字宽度、保留省略号兜底）。
- `npm run typecheck`、`npm run build` 通过。
- 浏览器实测（CDP）：8 个皮肤名 `truncatedCount=0`；顶栏按钮仍为 12px / `6px 10px`；语言选项恢复 8px 内边距；
  首屏与交互冒烟零错误。截图 `.workbuddy-ai/theme-sakura.png`、`theme-dark.png` 人工确认。
- 顺带把 5 个浏览器脚本的重复 CDP 代码抽成 `tests/browser/cdp.mjs`，并把固定 `setTimeout` 改为
  「等 `#btnSubtitle` 出现」，避免 Vite 冷启动/依赖预构建导致的假失败（本次确实踩到一次）。

## 经验
- 「组件化之后样式仍会泄漏」：后代选择器写在布局容器上，会一路打进浮层。给容器按钮加样式时优先用 `>`。
- 判断文字截断不要靠肉眼：直接量 `scrollWidth > clientWidth`，再用「容器宽 - padding - 边框 - gap」反推可用宽度。
- 视觉类回归适合做成「可量化的断言」（宽度 ≥ 字数 × 字号），比截图对比稳定。
- distilled: 2026-12-03
