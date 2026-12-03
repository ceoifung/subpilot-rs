# 产品介绍页视觉与文案优化

- date: 2026-12-03
- confirmed: 2026-12-03 用户确认页面效果与 GitHub 图标符合预期，并明确要求不加入 GPU 实机截图。
- intent: 用户要求“新添加的 @index.template.html 的产品介绍页面，重新给我优化一下，符合 /frontend-design 风格”，保留「闻弦歌，知雅意」，补足实际功能介绍并增强视觉表现；随后要求把导航栏的 GitHub 文字换成图标。
- files:
  - `doc/index.template.html`: 调整为深蓝、暖橙与青色的影院视觉，改写实际功能文案，并以带无障碍名称的 SVG 图标替换导航栏的 GitHub 文字。
  - `doc/index.html`: 由模板重新生成。
  - `tests/landing-page.test.mjs`: 验证功能文案与 GitHub 图标链接的无障碍名称。
  - `.ai/memory/active.md`: 记录完成状态与用户确认。
- data: 产品介绍页 Hero、功能说明、导航链接、生成页面。
- validation: `npm run generate:landing-page` 成功；`node --test tests/landing-page.test.mjs` 6/6 通过；浏览器确认 GitHub 链接无可见文字、保留 aria-label 并包含 SVG 图标；`git diff --check` 通过。
- pitfalls: 最初尝试用 GPU 版产品实机截图；截图流程不顺后，用户明确放弃截图，因此最终保留原 CSS 舞台示意，不应将实机截图描述为已完成。
- follow-ups: 无。
