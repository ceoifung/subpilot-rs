// 打开主题选择器并截图，用于人工比对文字是否完整。
import { openPage, cdpPort } from './cdp.mjs';

const PAGE_URL = process.argv[2] || 'http://127.0.0.1:5173/vue-smoke';
const OUT = process.argv[3] || 'theme-shot.png';
const THEME = process.argv[4] || '';

const page = await openPage({ port: cdpPort(), width: 1100, height: 760, scale: 2 });
try {
  await page.goto(PAGE_URL);
  await page.evaluate(`(async () => {
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    ${THEME ? `document.getElementById('btnTheme').click();
    await frame();
    document.querySelector('.theme-card[data-theme-id="${THEME}"]').click();
    await new Promise(r => setTimeout(r, 200));` : ''}
    document.getElementById('btnTheme').click();
    await frame();
    return true;
  })()`);
  await new Promise(r => setTimeout(r, 400));
  await page.screenshot(OUT);
  console.log(`saved ${OUT}`);
} finally {
  await page.close();
}
