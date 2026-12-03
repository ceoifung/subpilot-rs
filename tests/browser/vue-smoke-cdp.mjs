// 冒烟检查：等 Vue 挂载后读取运行期错误与关键节点。
import { openPage, cdpPort } from './cdp.mjs';

const PAGE_URL = process.argv[2] || 'http://127.0.0.1:5173/vue-smoke';
const page = await openPage({ port: cdpPort() });
try {
  await page.goto(PAGE_URL);
  await new Promise(r => setTimeout(r, 800));
  const report = await page.evaluate(`(() => {
    const overlays = [...document.querySelectorAll('.batch-overlay')];
    return JSON.stringify({
      appRoot: Boolean(document.querySelector('.app-root')),
      hasVideo: Boolean(document.getElementById('video')),
      statusText: document.getElementById('statusText')?.textContent || '',
      visibleOverlays: overlays.filter(el => getComputedStyle(el).display !== 'none').map(el => el.id),
      timeLabel: document.getElementById('timeLabel')?.textContent || '',
      playlistVisible: getComputedStyle(document.getElementById('btnPlaylistToggle')).display !== 'none',
      buttonCount: document.querySelectorAll('button').length,
      mountedChildren: document.getElementById('app')?.childElementCount || 0,
    });
  })()`);
  const parsed = JSON.parse(report);
  parsed.errors = page.errors;
  console.log(JSON.stringify(parsed, null, 2));
  if (page.errors.length) process.exitCode = 1;
} finally {
  await page.close();
}
