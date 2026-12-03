import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// 更新逻辑依赖 Tauri 运行时，Node 下不能真正执行；这里做静态契约校验，
// 防止回退到错误的 updater API（顶层 downloadAndInstall / available 字段 / 旧事件结构）。
const source = fs.readFileSync(new URL('../src/composables/useUpdater.ts', import.meta.url), 'utf8');

test('updater 使用 check() 返回 null 判无更新，而非 available 字段', () => {
  assert.ok(/const update\s*=\s*await\s+plugin\.check\(\)/.test(source), '应通过 plugin.check() 取值');
  assert.ok(/if\s*\(!update\)/.test(source), '应以 null 判断无更新');
  assert.ok(!/update\.available/.test(source), '不应使用已弃用的 update.available');
});

test('updater 插件动态加载，不在模块顶层静态 import（浏览器/Node 降级）', () => {
  assert.ok(/await\s+import\(['"]@tauri-apps\/plugin-updater['"]\)/.test(source), '应动态 import updater 插件');
  assert.ok(!/^import\s+.*@tauri-apps\/plugin-updater/m.test(source), '不应在顶层静态 import updater');
});

test('下载进度使用 Started/Progress/Finished 事件结构与 chunkLength/contentLength', () => {
  assert.ok(/event\.event\s*===\s*['"]Started['"]/.test(source));
  assert.ok(/event\.event\s*===\s*['"]Progress['"]/.test(source));
  assert.ok(/event\.data\.contentLength/.test(source), 'Started 用 contentLength 作总量');
  assert.ok(/event\.data\.chunkLength/.test(source), 'Progress 用 chunkLength 累加');
  assert.ok(!/\.transferred/.test(source), '不应用 transferred（旧 API）');
});

test('版本说明来自 Update.body，安装用实例方法 install + process.relaunch', () => {
  assert.ok(/update\.body/.test(source), '版本说明应使用 body');
  assert.ok(/currentUpdate\.install\(/.test(source), '安装应调用实例 install()');
  assert.ok(/import\(['"]@tauri-apps\/plugin-process['"]\)/.test(source), 'macOS/Linux 应 process.relaunch()');
});

test('批量导出或模型下载进行中时延后安装', () => {
  assert.ok(/batchState\.running/.test(source), '应检查批量任务状态');
  assert.ok(/entry\.downloading/.test(source), '应检查模型下载状态');
  assert.ok(/waitUntilIdle\(/.test(source), '应等待空闲后再安装');
});

test('启动后台检查不阻塞、不弹窗、不自动安装', () => {
  assert.ok(/export function bootstrapUpdater\(\)/.test(source));
  assert.ok(/checkForUpdate\(false\)/.test(source), '后台检查使用 silent 模式');
  assert.ok(!/bootstrapUpdater[\s\S]*installAndRestart/.test(source), '启动检查后不应直接安装');
});

// TopBar 更多菜单入口与弹窗接线
const topbar = fs.readFileSync(new URL('../src/components/TopBar.vue', import.meta.url), 'utf8');
const session = fs.readFileSync(new URL('../src/composables/useTopbarSession.ts', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8');

test('“更多”菜单有检查更新入口并接到意图', () => {
  assert.ok(/id="btnCheckUpdate"/.test(topbar), 'TopBar 缺少检查更新按钮');
  assert.ok(/topbarActions\.openUpdatePanel/.test(topbar) && /btnCheckUpdate/.test(topbar), '按钮未接 openUpdatePanel');
  assert.ok(/openUpdatePanel:/.test(session), 'useTopbarSession 未注册 openUpdatePanel');
});

test('更新弹窗挂载到 App 且受 updateOverlay 控制', () => {
  assert.ok(/id="updateOverlay"/.test(app), 'App 缺少 updateOverlay');
  assert.ok(/<UpdateDialog\s*\/>/.test(app), 'App 未渲染 UpdateDialog');
  assert.ok(/overlays\.updateOverlay/.test(app), 'updateOverlay 未绑定状态');
});

// 权限与插件注册
const capabilities = fs.readFileSync(new URL('../src-tauri/capabilities/default.json', import.meta.url), 'utf8');
const cargo = fs.readFileSync(new URL('../src-tauri/Cargo.toml', import.meta.url), 'utf8');

test('capabilities 含 updater 与 process 权限', () => {
  assert.ok(capabilities.includes('updater:default'), '缺少 updater 权限');
  assert.ok(capabilities.includes('process:allow-restart'), '缺少 restart（relaunch）权限');
});

test('Rust 依赖含 updater 与 process 插件', () => {
  assert.ok(/tauri-plugin-updater/.test(cargo), '缺少 tauri-plugin-updater');
  assert.ok(/tauri-plugin-process/.test(cargo), '缺少 tauri-plugin-process');
});
