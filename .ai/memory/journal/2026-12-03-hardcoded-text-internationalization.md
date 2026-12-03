# 补齐界面与运行时文案国际化

- date: 2026-12-03
- confirmed: 2026-12-03，用户确认效果符合预期
- intent: 用户认为“现在的代码里面，似乎还有硬编码的文本没有国际化”，要求检查并修改。
- files:
  - `src/i18n/index.ts`、`src/i18n/locales/zh-CN.json`、`en-US.json`: 补中英文界面文案与已知运行时状态映射。
  - `src/components/`、`src/composables/`、`src/model-loading.ts`、`src/themes.ts`、`src/settings/mount.ts`: 将控件、主题、状态栏、批量/模型面板、启动失败等展示接入翻译。
  - `tests/i18n.test.mjs`、`tests/theme.test.mjs`: 验证 locale key/插值一致、运行时状态和主题 key。
- data: Vue I18n、主题元数据、前端状态及 Rust 返回给界面的固定状态文案。
- pitfalls: emoji `📦` 是代理对，不能直接与其他 BMP 图标放在同一正则字符类中匹配；新增回归用例后改为显式 alternation。任意系统/底层错误文本无法由固定映射保证翻译，未知内容保留原文。
- follow-ups: 若后端错误需要完整国际化，后续将自由文本错误改为结构化错误码与参数。
- distilled: 2026-12-03
