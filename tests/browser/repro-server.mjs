// 使用真实index.html/main.js，只有Tauri后端替换为测试桩。
import { createServer } from 'vite';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const server = await createServer({
  root,
  server: { host: '127.0.0.1', port: 0, strictPort: true, open: false },
  plugins: [{
    name: 'player-browser-repro',
    configureServer(vite) {
      vite.middlewares.use(async (req, res, next) => {
        if (req.url?.startsWith('/slow-hls/')) {
          try {
            // 对照模式：只延迟本地测试流TS响应，不改变播放器事件或视频内容。
            const path = req.url.slice('/slow-hls'.length);
            if (!/^\/sintel\/(?:index\.m3u8|seg\d+\.ts)$/.test(path)) { res.statusCode = 404; return res.end(); }
            if (path.endsWith('.ts')) await new Promise(resolve => setTimeout(resolve, 5000));
            const response = await fetch(`http://127.0.0.1:8765${path}`);
            res.statusCode = response.status;
            res.setHeader('Content-Type', response.headers.get('content-type') || 'application/octet-stream');
            res.end(Buffer.from(await response.arrayBuffer()));
          } catch (e) { next(e); }
          return;
        }
        if (req.url?.split('?')[0] !== '/player-repro') return next();
        try {
          const html = (await fs.readFile(new URL('../../index.html', import.meta.url), 'utf8'))
            .replace('<head>', '<head><script src="/tests/browser/tauri-stub.js"></script><script src="/tests/browser/pl-probe.js"></script>')
            .replace('</body>', '<script type="module" src="/tests/browser/diagnostics.js"></script></body>');
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(await vite.transformIndexHtml('/player-repro', html));
        } catch (e) { next(e); }
      });
    },
  }],
});
await server.listen();
const { port } = server.httpServer.address();
console.log(`REPRO_URL=http://127.0.0.1:${port}/player-repro`);
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await server.close(); process.exit(0); });
