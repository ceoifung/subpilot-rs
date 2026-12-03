// 校验顶栏按钮与弹层几何尺寸，确认 `.topbar > button` 收窄作用域后没有回归。
import { openPage, cdpPort } from './cdp.mjs';

const PAGE_URL = process.argv[2] || 'http://127.0.0.1:5173/vue-smoke';
const page = await openPage({ port: cdpPort() });
try {
  await page.goto(PAGE_URL);
  const raw = await page.evaluate(`(async () => {
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const box = sel => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, fs: cs.fontSize, pad: cs.padding };
    };
    const out = {
      topbarButtons: [...document.querySelectorAll('.topbar > button')].map(b => ({ id: b.id, ...box('#' + b.id) })),
    };

    document.querySelector('.tools-menu > summary').click();
    await frame();
    out.toolsMenu = [...document.querySelectorAll('.tools-popover button')].map(b => ({
      text: b.textContent.trim(), w: Math.round(b.getBoundingClientRect().width), fs: getComputedStyle(b).fontSize,
    }));
    document.querySelector('.tools-menu > summary').click();

    document.getElementById('btnLocale').click();
    await frame();
    out.localeOptions = [...document.querySelectorAll('.locale-option')].map(b => ({
      text: b.textContent.trim(), w: Math.round(b.getBoundingClientRect().width),
      fs: getComputedStyle(b).fontSize, pad: getComputedStyle(b).padding,
    }));
    document.getElementById('btnLocale').click();

    out.themeToggle = box('#btnTheme');
    out.windowButton = box('#windowMinimize');
    return JSON.stringify(out, null, 2);
  })()`);
  const report = JSON.parse(raw);
  console.log(raw);

  // 回归断言：顶栏按钮与皮肤按钮必须保持 12px / 6px 10px 的一致尺寸
  const expected = { fs: '12px', pad: '6px 10px' };
  const mismatched = [
    ...report.topbarButtons.map(b => ({ name: b.id, ...b })),
    { name: 'btnTheme', ...report.themeToggle },
  ].filter(item => item.fs !== expected.fs || item.pad !== expected.pad);
  if (mismatched.length) {
    console.error('✗ 顶栏按钮尺寸不一致:', mismatched.map(m => `${m.name}(${m.fs}/${m.pad})`).join(', '));
    process.exitCode = 1;
  }
} finally {
  await page.close();
}
