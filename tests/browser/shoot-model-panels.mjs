// 分别截取「缺模型下载弹窗」和「更多 → 模型管理」面板，用于人工检查样式。
import { openPage, cdpPort } from './cdp.mjs';

const BASE_URL = process.argv[2] || 'http://127.0.0.1:5173/vue-smoke';
const DOWNLOAD_OUT = process.argv[3] || 'model-download-shot.png';
const MANAGER_OUT = process.argv[4] || 'model-manager-shot.png';

const page = await openPage({ port: cdpPort(), width: 1280, height: 800, scale: 2 });
try {
  // 缺模型：启动自检应自动弹出改造后的下载面板；等到真正可见再截。
  await page.goto(`${BASE_URL}?missingModels=1`);
  const downloadReady = await page.evaluate(`(async () => {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const overlay = document.getElementById('modelOverlay');
      if (overlay && getComputedStyle(overlay).display !== 'none') return true;
      await new Promise(r => setTimeout(r, 100));
    }
    return false;
  })()`);
  if (!downloadReady) throw new Error('模型下载面板未在超时内弹出');
  await new Promise(resolve => setTimeout(resolve, 200));
  await page.screenshot(DOWNLOAD_OUT);
  console.log(`saved ${DOWNLOAD_OUT}`);

  // 模型齐全：从更多菜单打开模型管理面板。
  await page.goto(BASE_URL);
  await page.evaluate(`document.getElementById('btnModelManager').click()`);
  await page.evaluate(`(async () => {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const overlay = document.getElementById('modelManagerOverlay');
      if (overlay && getComputedStyle(overlay).display !== 'none') return true;
      await new Promise(r => setTimeout(r, 100));
    }
    return false;
  })()`);
  await new Promise(resolve => setTimeout(resolve, 200));
  await page.screenshot(MANAGER_OUT);
  console.log(`saved ${MANAGER_OUT}`);

  if (page.errors.length) {
    console.error(JSON.stringify(page.errors, null, 2));
    process.exitCode = 1;
  }
} finally {
  await page.close();
}
