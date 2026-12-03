// 量取主题选择器里名字的实际可用宽度与字体尺寸，用于确认文字没有被截断。
import { openPage, cdpPort } from './cdp.mjs';

const PAGE_URL = process.argv[2] || 'http://127.0.0.1:5173/vue-smoke';
const page = await openPage({ port: cdpPort() });
try {
  await page.goto(PAGE_URL);
  const raw = await page.evaluate(`(async () => {
    document.getElementById('btnTheme').click();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const popover = document.getElementById('themePopover');
    const card = document.querySelector('.theme-card');
    const name = document.querySelector('.theme-card-name');
    const cs = getComputedStyle(name);
    const cards = [...document.querySelectorAll('.theme-card')].map(c => {
      const n = c.querySelector('.theme-card-name');
      return { text: n.textContent, client: n.clientWidth, scroll: n.scrollWidth, truncated: n.scrollWidth > n.clientWidth };
    });
    return JSON.stringify({
      popoverWidth: popover.getBoundingClientRect().width,
      gridColumns: getComputedStyle(document.querySelector('.theme-grid')).gridTemplateColumns,
      cardWidth: card.getBoundingClientRect().width,
      nameBox: name.getBoundingClientRect().width,
      fontSize: cs.fontSize,
      letterSpacing: cs.letterSpacing,
      truncatedCount: cards.filter(c => c.truncated).length,
      cards,
    }, null, 2);
  })()`);
  const report = JSON.parse(raw);
  console.log(raw);
  if (report.truncatedCount > 0) {
    console.error(`✗ ${report.truncatedCount} 个主题名仍被截断`);
    process.exitCode = 1;
  }
} finally {
  await page.close();
}
