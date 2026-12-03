// 极简 CDP 客户端：连接浏览器级 WebSocket，创建页面并求值。
// 仅测试用；Node 22 自带 WebSocket，无需额外依赖。
import fs from 'node:fs/promises';

const DEFAULT_PORT = 9333;

async function browserWsUrl(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      if (info.webSocketDebuggerUrl) return info.webSocketDebuggerUrl;
    } catch { /* 浏览器还没起来 */ }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`CDP 浏览器未就绪（端口 ${port}）`);
}

/** 建立连接并打开一个新页面；返回操作该页面的方法。 */
export async function openPage({ port = DEFAULT_PORT, width = 1280, height = 800, scale = 1 } = {}) {
  const ws = new WebSocket(await browserWsUrl(port));
  let seq = 0;
  const pending = new Map();
  const listeners = new Set();

  ws.addEventListener('message', event => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
      return;
    }
    for (const listener of listeners) listener(msg);
  });
  await new Promise(resolve => ws.addEventListener('open', resolve));

  const send = (method, params = {}, sessionId) => new Promise(resolve => {
    const id = ++seq;
    pending.set(id, resolve);
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    ws.send(JSON.stringify(payload));
  });

  const { result: { targetId } } = await send('Target.createTarget', { url: 'about:blank' });
  const { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: scale, mobile: false,
  }, sessionId);

  /** 收集运行期异常与 console.error，用于冒烟断言。 */
  const errors = [];
  listeners.add(msg => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push(msg.params.args.map(a => a.value ?? a.description).join(' '));
    }
  });

  async function evaluate(expression) {
    const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (response.result?.exceptionDetails) {
      throw new Error(response.result.exceptionDetails.exception?.description || '求值失败');
    }
    return response.result.result.value;
  }

  /** 等 Vue 真正挂载完成，避免 Vite 冷启动/依赖预构建期间误判。 */
  async function waitForApp(timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const ready = await evaluate(`Boolean(document.getElementById('btnSubtitle') && document.querySelector('.app-root'))`);
      if (ready) return;
      await new Promise(r => setTimeout(r, 200));
    }
    throw new Error('Vue 界面未在超时内挂载');
  }

  async function goto(url) {
    await send('Page.navigate', { url }, sessionId);
    await waitForApp();
  }

  async function screenshot(file) {
    const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }, sessionId);
    await fs.writeFile(file, Buffer.from(shot.result.data, 'base64'));
    return file;
  }

  async function close() {
    await send('Target.closeTarget', { targetId });
    ws.close();
  }

  return { errors, evaluate, waitForApp, goto, screenshot, close };
}

export function cdpPort() {
  return Number(process.env.CDP_PORT || DEFAULT_PORT);
}
