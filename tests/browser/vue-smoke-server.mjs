// 迁移后的 Vue 界面冒烟检查：真实 index.html + main.ts，Tauri 用桩替代。
// 只在测试期间使用，不进入桌面应用。
import { createServer } from 'vite';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const server = await createServer({
  root,
  server: { host: '127.0.0.1', port: 0, strictPort: true, open: false },
  plugins: [{
    name: 'vue-smoke',
    configureServer(vite) {
      vite.middlewares.use(async (req, res, next) => {
        if (req.url?.split('?')[0] !== '/vue-smoke') return next();
        const html = (await fs.readFile(new URL('../../index.html', import.meta.url), 'utf8'))
          .replace('<head>', '<head><script src="/tests/browser/tauri-stub.js"></script>');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(await vite.transformIndexHtml('/vue-smoke', html));
      });
    },
  }],
});
await server.listen();
const { port } = server.httpServer.address();
console.log(`SMOKE_URL=http://127.0.0.1:${port}/vue-smoke`);
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await server.close(); process.exit(0); });
