// 冒烟检查第二阶段：点击顶栏与播放控制按钮，确认意图注册生效且无运行期错误。
// 每次读取状态前等两帧，避免读到 Vue 更新前的旧值。
import { openPage, cdpPort } from './cdp.mjs';

const PAGE_URL = process.argv[2] || 'http://127.0.0.1:5173/vue-smoke';
const page = await openPage({ port: cdpPort() });

const act = (body, read) => page.evaluate(`(async () => {
  const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  ${body}
  await frame();
  return ${read};
})()`);

const report = {};
try {
  await page.goto(PAGE_URL);

  report.subtitleOpened = await act(
    `document.getElementById('btnSubtitle').click();`,
    `getComputedStyle(document.getElementById('subtitleSettingsOverlay')).display`,
  );
  report.subtitleClosed = await act(
    `document.getElementById('subtitleSettingsOverlay').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`,
    `getComputedStyle(document.getElementById('subtitleSettingsOverlay')).display`,
  );
  report.inferenceOpened = await act(
    `document.getElementById('btnInference').click();`,
    `getComputedStyle(document.getElementById('inferenceOverlay')).display`,
  );
  report.inferenceClosed = await act(
    `document.getElementById('inferenceClose').click();`,
    `getComputedStyle(document.getElementById('inferenceOverlay')).display`,
  );

  // 模型管理：更多菜单入口可用，面板展示角色与运行设备
  report.modelManagerOpened = await act(
    `document.getElementById('btnModelManager').click();`,
    `getComputedStyle(document.getElementById('modelManagerOverlay')).display`,
  );
  report.modelManagerCards = await page.evaluate(`document.querySelectorAll('#modelManagerList .model-card').length`);
  report.modelManagerDevices = await page.evaluate(
    `[...document.querySelectorAll('#modelManagerList .model-card__meta > span:first-child')].map(el => el.textContent.trim())`,
  );
  report.modelManagerClosed = await act(
    `document.getElementById('modelManagerClose').click();`,
    `getComputedStyle(document.getElementById('modelManagerOverlay')).display`,
  );

  // 主题切换：点开面板选浅色主题
  report.themeApplied = await act(
    `document.getElementById('btnTheme').click();
     document.querySelector('.theme-card[data-theme-id="light"]').click();`,
    `document.documentElement.dataset.theme`,
  );

  // 播放控制：同步偏移与静音状态
  report.syncAfterLate = await act(
    `document.getElementById('btnSyncLate').click();`,
    `document.getElementById('syncLabel').textContent`,
  );
  report.mutedAfterClick = await act(
    `document.getElementById('btnMute').click();`,
    `document.getElementById('btnMute').getAttribute('aria-pressed')`,
  );
  // 无视频时点击播放/快进不应抛错，也不应把图标切到「暂停」
  report.playNoVideo = await act(
    `document.getElementById('btnPlay').click();
     document.getElementById('btnBack').click();
     document.getElementById('btnFwd').click();`,
    `document.getElementById('btnPlay').dataset.playing`,
  );

  // 界面语言切换：选项顺序为 跟随系统 / 中文 / English
  report.localeZhLabel = await act(
    `document.getElementById('btnLocale').click();
     document.querySelectorAll('.locale-option')[1].click();`,
    `document.getElementById('btnSubtitle').textContent`,
  );
  report.localeEnLabel = await act(
    `document.getElementById('btnLocale').click();
     document.querySelectorAll('.locale-option')[2].click();`,
    `document.getElementById('btnSubtitle').textContent`,
  );

  // 批量面板：打开后应有默认目标语言且不报错
  report.batchOpened = await act(
    `document.getElementById('btnBatch').click();`,
    `getComputedStyle(document.getElementById('batchOverlay')).display`,
  );
  report.batchSummaryVisible = await page.evaluate(`Boolean(document.getElementById('batchSummary'))`);

  report.errors = page.errors;
  console.log(JSON.stringify(report, null, 2));
  if (page.errors.length) process.exitCode = 1;
  if (report.modelManagerOpened !== 'flex' || report.modelManagerCards !== 2 || report.modelManagerClosed !== 'none') {
    process.exitCode = 1;
  }
} finally {
  await page.close();
}
